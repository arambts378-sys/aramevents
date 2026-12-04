import 'server-only';
import { after } from 'next/server';

import { registrationsService } from '@/services/registrations';
import { processRegistrationIntegrationJobs } from '@/services/integrations/processor';
import { qrCredentialsService } from '@/services/qrCredentials';

import { createAdminClient } from '@/lib/supabase/admin';
import { refundUnusedTicketPayment } from '@/lib/payments/razorpay';
import { issueInvoice } from '@/lib/payments/invoices.server';
import { sendBookingTicketsEmail, sendTicketEmail } from '@/services/purchaseEmails.server';
import { sendTicketWhatsApp, whatsappTicketsEnabled } from '@/services/whatsappTickets.server';
import { ticketImagePng } from '@/lib/tickets/renderTicketImage.server';
import { getActivityCorrelationId, recordPlatformActivity, resolveActivityWorkspace } from '@/services/platformActivity.server';
import { bookSeats, loadSeatMap, seatsForOrder } from '@/services/seating.server';
import { seatKeysFrom } from '@/lib/seating/seatMap';
import { ticketImageUrl } from '@/lib/whatsapp/ticketImageLink';

export type RegistrationActionResult =
  | {
      ok: true;
      registration_id: string;
      registration_number: string;
      qrToken?: string;
      /** The event has an email integration, so a ticket email was attempted. */
      emailQueued: boolean;
      emailDeliveryFailed: boolean;
      /** The attendee asked for their ticket on WhatsApp and it was sent. */
      whatsappSent: boolean;
      /** Private link to the invoice, for paid tickets */
      invoiceUrl?: string | null;
      /** Every ticket booked: one per seat with reserved seating, otherwise just the one */
      tickets?: { registration_id: string; registration_number: string; qrToken?: string; seatLabel?: string; imageUrl?: string | null }[];
    }
  | {
      ok: false;
      error: string;
      /** For paid tickets: what happened to the money when the registration failed. */
      payment?: 'refunded' | 'released' | 'not_refunded';
    };

export type TicketPersonData = {
  first_name: string;
  last_name?: string;
  email: string;
  phone?: string;
  organization?: string;
  job_title?: string;
  distance_category_id?: string;
  ticket_type_id?: string;
  quantity?: number;
  payment_order_id?: string;
  gender?: string;
  age?: string;
  t_shirt_size?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  /** Ticked "Also send my ticket on WhatsApp" (true from the form, 'yes' from a saved checkout) */
  whatsapp_opt_in?: boolean | string;
  /** Reserved seating: the seats picked (array from the form, comma-separated from a saved checkout) */
  seat_keys?: string[] | string;
  /** The buyer's seat hold, from the seat picker */
  seat_hold_token?: string;
};

/**
 * The registration a paid order already created, when the same order is finished twice: by the
 * browser and by the Razorpay webhook. Only the payer has the order ID, and the email must match.
 */
async function registrationForOrder(orderId: string, email: string) {
  const db = createAdminClient();
  const { data: payment } = await db
    .from('ticket_payments')
    .select('status, email, registration_id')
    .eq('razorpay_order_id', orderId)
    .maybeSingle();
  if (!payment || payment.status !== 'used' || !payment.registration_id) return null;
  if (payment.email.toLowerCase() !== email.trim().toLowerCase()) return null;
  const { data: reg } = await db
    .from('registrations')
    .select('id, registration_number')
    .eq('id', payment.registration_id)
    .maybeSingle();
  return reg ? { success: true, registration_id: reg.id as string, registration_number: reg.registration_number as string } : null;
}

/** One booked ticket: a registration with its own ticket ID (and seat, with reserved seating). */
interface BookedTicket {
  registration_id: string;
  registration_number: string;
  seat_label?: string;
}

/**
 * Registers an attendee: the public form (through its server action) and the Razorpay webhook,
 * when a buyer paid but closed the page before the registration was sent. Returns errors instead
 * of throwing them: in production Next.js replaces thrown server action messages with a generic
 * one, and attendees need the real reason (sold out, already registered, refund status...).
 *
 * With reserved seating (`seat_keys`), every seat is its own registration, ticket ID and QR code.
 */
export async function completeTicketRegistration(
  eventId: string,
  personData: TicketPersonData,
): Promise<RegistrationActionResult> {
  const seatKeys = seatKeysFrom(personData.seat_keys);
  const { seat_keys: _seatKeys, seat_hold_token: holdToken, ...person } = personData;
  void _seatKeys;

  const bookedBefore = async (): Promise<BookedTicket[] | null> => {
    if (!person.payment_order_id) return null;
    if (seatKeys.length) return seatsForOrder(eventId, person.payment_order_id, person.email);
    const one = await registrationForOrder(person.payment_order_id, person.email);
    return one ? [one] : null;
  };

  let bookings: BookedTicket[];
  // Set when this paid order was already booked (by the webhook or an earlier attempt).
  let alreadyBooked = false;
  try {
    const existing = await bookedBefore();
    if (existing) {
      bookings = existing;
      alreadyBooked = true;
    } else if (seatKeys.length) {
      // 1. Book the seats (one registration per seat, in one transaction)
      bookings = await bookSeats(eventId, { ...person, quantity: seatKeys.length }, seatKeys, holdToken || '');
    } else {
      // A tier on the seat map is only sold with a seat.
      const seatMap = person.ticket_type_id ? await loadSeatMap(eventId) : null;
      if (seatMap?.sections.some((s) => s.ticketTypeId === person.ticket_type_id)) throw new Error('Choose your seats first.');
      // 1. Submit Registration (creates records + initial jobs in DB)
      const result = await registrationsService.submitPublicRegistration(eventId, person);
      if (!result?.success || !result.registration_id) throw new Error('Registration failed');
      bookings = [result];
    }
  } catch (error) {
    // Lost a race with the other finisher of this order: that one booked it, so this is a success.
    if (await bookedBefore()) return completeTicketRegistration(eventId, personData);

    await recordPlatformActivity({
      workspaceId: await resolveActivityWorkspace(eventId),
      action: 'registration.failed',
      resourceType: 'event',
      resourceId: eventId,
      outcome: 'failure',
      errorCode: 'REGISTRATION_FAILED',
      correlationId: getActivityCorrelationId(),
    });
    const message = (error as Error)?.message || 'Registration failed. Please try again.';

    // The attendee already paid but did not get a ticket: give the money back.
    if (person.payment_order_id) {
      const payment = await refundUnusedTicketPayment(person.payment_order_id, message);
      return { ok: false, error: message, payment };
    }
    return { ok: false, error: message };
  }

  // 2. Invoice for a paid order: one invoice, whatever the number of seats.
  let invoiceUrl: string | null = null;
  if (person.payment_order_id) {
    const supabase = createAdminClient();
    // The booking is done: the saved checkout details are no longer needed.
    await supabase.from('ticket_payments').update({ checkout_payload: null }).eq('razorpay_order_id', person.payment_order_id);
    const { data: ticket } = person.ticket_type_id
      ? await supabase.from('event_ticket_types').select('name').eq('id', person.ticket_type_id).maybeSingle()
      : { data: null };
    const { data: ev } = await supabase.from('events').select('name').eq('id', eventId).maybeSingle();
    const what =
      bookings.length > 1
        ? `${bookings.length} × ${ticket?.name ?? 'Ticket'} — ${ev?.name ?? 'Event'} (${bookings.map((b) => b.registration_number).join(', ')})`
        : `${ticket?.name ?? 'Ticket'} — ${ev?.name ?? 'Event'} (${bookings[0].registration_number})`;
    invoiceUrl = await issueInvoice({
      source: 'ticket',
      orderId: person.payment_order_id,
      description: what,
      buyer: {
        name: `${person.first_name} ${person.last_name ?? ''}`.trim(),
        email: person.email,
        phone: person.phone,
        organization: person.organization,
      },
      registrationId: bookings[0].registration_id,
    });
  }

  // 3. Every ticket gets its QR code now. Sending them (one email for the whole booking, one
  //    WhatsApp per ticket) takes several seconds, so it runs after the response: Razorpay's
  //    server notice hangs up after a few seconds, and that cancelled the work half way (no email).
  const tickets = await Promise.all(
    bookings.map(async (booking) => {
      let qrToken: string | undefined;
      try {
        qrToken = (await qrCredentialsService.ticketToken(eventId, booking.registration_id)) ?? undefined;
      } catch (error) {
        console.error('QR ticket generation failed', error);
      }
      return { booking, qrToken };
    }),
  );
  const first = tickets[0];
  // Every buyer's ticket also goes to their (WhatsApp-verified) number whenever WhatsApp is set up.
  const wantsWhatsApp = whatsappTicketsEnabled();

  const notify = async () => {
    let combinedEmail = false;
    if (bookings.length > 1 && !alreadyBooked) {
      const { data: integration } = await createAdminClient()
        .from('event_integrations')
        .select('provider')
        .eq('event_id', eventId)
        .eq('provider', 'email')
        .eq('is_active', true)
        .maybeSingle();
      // Same rule as single tickets: Aram's email for paid bookings, or when the event has no email integration.
      combinedEmail = Boolean(person.payment_order_id) || !integration;
    }
    // Each ticket picture is drawn once, one after another, and stored; the email and the WhatsApp
    // messages then reuse the stored pictures. WhatsApp for a ticket goes as soon as its picture is
    // ready, and the email as soon as all are, so nothing waits on anything it does not need.
    let drawing: Promise<void> = Promise.resolve();
    const pictureReady = tickets.map((t) => {
      drawing = drawing.then(async () => {
        if (alreadyBooked || !t.qrToken) return;
        await ticketImagePng({ eventId, registrationId: t.booking.registration_id, token: t.qrToken }).catch(() => null);
      });
      return drawing;
    });
    const sendEmail = async () => {
      if (!combinedEmail) return;
      await Promise.all(pictureReady);
      const sent = await sendBookingTicketsEmail({
        eventId,
        tickets: tickets.map((d) => ({ registrationId: d.booking.registration_id, qrToken: d.qrToken })),
        invoiceUrl,
      });
      if (!sent) {
        await recordPlatformActivity({
          workspaceId: await resolveActivityWorkspace(eventId),
          action: 'integration.delivery_failed',
          resourceType: 'registration',
          resourceId: tickets[0].booking.registration_id,
          outcome: 'failure',
          errorCode: 'EMAIL_DELIVERY_FAILED',
          correlationId: getActivityCorrelationId(),
          metadata: { provider: 'email', eventType: 'qr_delivery', tickets: tickets.length },
        });
      }
    };
    const sendEach = async () => {
      for (const [i, booking] of bookings.entries()) {
        await pictureReady[i];
        await deliverTicket(eventId, person, booking, { alreadyBooked, invoiceUrl, skipEmail: combinedEmail });
      }
    };
    await Promise.allSettled([sendEmail(), sendEach()]);
  };
  try {
    after(notify);
  } catch {
    // Not inside a request (scripts, tests): send now.
    await notify();
  }

  return {
    ok: true,
    registration_id: first.booking.registration_id,
    registration_number: first.booking.registration_number,
    qrToken: first.qrToken,
    // Sent in the background right after this; failures are logged and can be resent by the organizer.
    emailQueued: true,
    emailDeliveryFailed: false,
    whatsappSent: wantsWhatsApp,
    invoiceUrl,
    tickets: tickets.map((d) => ({
      registration_id: d.booking.registration_id,
      registration_number: d.booking.registration_number,
      qrToken: d.qrToken,
      // No row or seat on tickets: the page and downloads use the ticket type instead.
      seatLabel: undefined,
      // The ticket image (same picture as the email and WhatsApp), as a signed link on this site.
      imageUrl: d.qrToken ? ticketImageUrl('', { eventId, registrationId: d.booking.registration_id, token: d.qrToken }) : null,
    })),
  };
}

/** The QR code, ticket email and WhatsApp ticket for one booked registration. */
async function deliverTicket(
  eventId: string,
  personData: Omit<TicketPersonData, 'seat_keys' | 'seat_hold_token'>,
  result: BookedTicket,
  options: { alreadyBooked: boolean; invoiceUrl: string | null; skipEmail?: boolean },
) {
  const { alreadyBooked, invoiceUrl, skipEmail = false } = options;

  // Generate the QR credential. The registration is already saved, so a failure here
  // is reported to the attendee without undoing (or refunding) the booking.
  let qrToken: string | undefined;
  try {
    // Admin read, and race-safe: the buyer is not signed in, and the payment webhook (which can
    // arrive more than once) may be finishing the same order and creating the credential right now.
    qrToken = (await qrCredentialsService.ticketToken(eventId, result.registration_id)) ?? undefined;
  } catch (error) {
    console.error('QR ticket generation failed', error);
  }
  if (!qrToken) {
    await recordPlatformActivity({
      workspaceId: await resolveActivityWorkspace(eventId),
      action: 'ticket.generation_failed',
      resourceType: 'registration',
      resourceId: result.registration_id,
      outcome: 'failure',
      errorCode: 'TICKET_GENERATION_FAILED',
      correlationId: getActivityCorrelationId(),
    });
  }

  // Ticket email
  let emailDeliveryFailed = false;
  let emailQueued = false;
  try {
    const supabase = createAdminClient();
    const { data: integrations } = await supabase
      .from('event_integrations')
      .select('provider')
      .eq('event_id', eventId)
      .eq('provider', 'email')
      .eq('is_active', true)
      .maybeSingle();

    if (alreadyBooked || skipEmail) {
      // An order finished twice (browser and webhook) emails once: the first finisher already sent it.
      // skipEmail: this ticket goes out in the booking's single email instead.
      emailQueued = !skipEmail;
    } else if (personData.payment_order_id || !integrations) {
      // Paid tickets always get Aram's ticket + invoice email; free tickets get it when the event has
      // no email integration of its own. Sent to the email typed on the form.
      emailQueued = true;
      const sent = await sendTicketEmail({
        eventId,
        registrationId: result.registration_id,
        qrToken,
        invoiceUrl,
      });
      if (!sent) throw new Error('Ticket email could not be sent');
    } else if (integrations) {
      emailQueued = true;
      const payload = {
        registrationId: result.registration_id,
        registrationNumber: result.registration_number,
        attendee: {
          firstName: personData.first_name,
          lastName: personData.last_name,
          email: personData.email,
          phone: personData.phone
        }
      };

      const idempotencyKey = `${eventId}:${result.registration_id}:email:qr_delivery`;

      await supabase.from('integration_jobs').insert({
        event_id: eventId,
        registration_id: result.registration_id,
        provider: 'email',
        event_type: 'qr_delivery',
        payload: payload,
        idempotency_key: idempotencyKey,
        next_attempt_at: new Date().toISOString()
      }).select('*').maybeSingle(); // This will safely fail on conflict (duplicate) due to idempotency_key

      // Try to process immediately
      await processRegistrationIntegrationJobs(result.registration_id);
    }
  } catch (emailErr) {
    await recordPlatformActivity({
      workspaceId: await resolveActivityWorkspace(eventId),
      action: 'integration.delivery_failed',
      resourceType: 'registration',
      resourceId: result.registration_id,
      outcome: 'failure',
      errorCode: 'EMAIL_DELIVERY_FAILED',
      correlationId: getActivityCorrelationId(),
      metadata: { provider: 'email', eventType: 'qr_delivery' },
    });
    console.error("Email queuing/processing failed", emailErr);
    emailDeliveryFailed = true;
  }

  // Ticket on WhatsApp for every buyer, whenever WhatsApp is set up
  let whatsappSent = false;
  if (whatsappTicketsEnabled()) {
    const supabase = createAdminClient();
    // Remember it, so the organizer's "Resend ticket" also sends it on WhatsApp.
    const { data: reg } = await supabase.from('registrations').select('metadata').eq('id', result.registration_id).maybeSingle();
    await supabase
      .from('registrations')
      .update({ metadata: { ...((reg?.metadata as Record<string, unknown>) ?? {}), whatsapp_opt_in: true } })
      .eq('id', result.registration_id);

    if (alreadyBooked) {
      // The first finisher of this order already sent it.
      whatsappSent = true;
    } else if (qrToken) {
      // Draw (and store) the ticket picture first, so WhatsApp's download of it is instant, then
      // send; one retry, so a single hiccup does not leave a ticket unsent.
      await ticketImagePng({ eventId, registrationId: result.registration_id, token: qrToken }).catch(() => null);
      let outcome = await sendTicketWhatsApp({ eventId, registrationId: result.registration_id, qrToken });
      if (outcome === 'failed') outcome = await sendTicketWhatsApp({ eventId, registrationId: result.registration_id, qrToken });
      whatsappSent = outcome === 'sent';
      if (outcome === 'failed' || outcome === 'no_phone') {
        await recordPlatformActivity({
          workspaceId: await resolveActivityWorkspace(eventId),
          action: 'integration.delivery_failed',
          resourceType: 'registration',
          resourceId: result.registration_id,
          outcome: 'failure',
          errorCode: 'INTEGRATION_DELIVERY_FAILED',
          correlationId: getActivityCorrelationId(),
          metadata: { provider: 'whatsapp', eventType: 'qr_delivery', reason: outcome === 'no_phone' ? 'invalid_phone' : 'send_failed' },
        });
      }
    }
  }

  return { qrToken, emailQueued, emailDeliveryFailed, whatsappSent };
}
