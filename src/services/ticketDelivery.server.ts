import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendBookingTicketsEmail, sendTicketEmail } from '@/services/purchaseEmails.server';
import { sendTicketWhatsApp, whatsappTicketsEnabled } from '@/services/whatsappTickets.server';
import { getActivityCorrelationId, recordPlatformActivity, resolveActivityWorkspace } from '@/services/platformActivity.server';

/*
 * Sends a booking's tickets: one WhatsApp message per ticket and one email with every ticket.
 *
 * Three callers try this: the server right after booking, the buyer's confirmation page, and a
 * database timer every minute (deliver-pending) for anything still unsent, so a ticket goes out
 * even if the first two were cut off. A database claim (claim_ticket_delivery) makes sure each
 * ticket goes out once.
 *
 * Nothing here draws a ticket picture: drawing takes a lot of memory, and a Worker that ran out
 * mid-send was killed with the send. WhatsApp downloads the picture from the image route, and the
 * email links it (or attaches it, when already drawn).
 */

export type ChannelOutcome = 'sent' | 'already_sent' | 'in_progress' | 'failed' | 'skipped';

export interface BookingDeliveryResult {
  whatsapp: Record<string, ChannelOutcome>;
  email: ChannelOutcome;
}

/**
 * How long a claim lasts before another sender may take over (a sender that was cut off). Short, so
 * a killed sender delays a ticket by seconds, not minutes; one send takes about a second.
 */
const LEASE_SECONDS = 20;

async function claim(registrationId: string, channel: 'whatsapp' | 'email') {
  const { data, error } = await createAdminClient().rpc('claim_ticket_delivery', {
    p_registration_id: registrationId,
    p_channel: channel,
    p_lease_seconds: LEASE_SECONDS,
  });
  if (error) throw new Error(`claim_ticket_delivery: ${error.message}`);
  return data === true;
}

async function finish(registrationId: string, channel: 'whatsapp' | 'email', sent: boolean) {
  const { error } = await createAdminClient().rpc('finish_ticket_delivery', {
    p_registration_id: registrationId,
    p_channel: channel,
    p_sent: sent,
  });
  if (error) console.error('[ticket-delivery] finish failed', error.message);
}

/** Why a claim was refused: already sent, or someone is sending it right now. */
async function busyReason(registrationId: string, channel: 'whatsapp' | 'email'): Promise<ChannelOutcome> {
  const { data } = await createAdminClient().from('registrations').select('metadata').eq('id', registrationId).maybeSingle();
  const meta = (data?.metadata ?? {}) as Record<string, unknown>;
  return meta[`${channel}_sent_at`] ? 'already_sent' : 'in_progress';
}

async function logFailure(eventId: string, registrationId: string, provider: 'whatsapp' | 'email', reason: string) {
  await recordPlatformActivity({
    workspaceId: await resolveActivityWorkspace(eventId),
    action: 'integration.delivery_failed',
    resourceType: 'registration',
    resourceId: registrationId,
    outcome: 'failure',
    errorCode: provider === 'email' ? 'EMAIL_DELIVERY_FAILED' : 'INTEGRATION_DELIVERY_FAILED',
    correlationId: getActivityCorrelationId(),
    metadata: { provider, eventType: 'qr_delivery', reason },
  }).catch(() => undefined);
}

/**
 * Whether this booking's email is Aram's own ticket email: always for paid bookings, and for free
 * ones when the event has no email integration (that one sends its own, see deliverTicket).
 */
export async function usesAramEmail(eventId: string, paid: boolean) {
  if (paid) return true;
  const { data } = await createAdminClient()
    .from('event_integrations')
    .select('provider')
    .eq('event_id', eventId)
    .eq('provider', 'email')
    .eq('is_active', true)
    .maybeSingle();
  return !data;
}

/** Sends every ticket of one booking that has not gone out yet. Never throws. */
export async function deliverBookingTickets(input: {
  eventId: string;
  tickets: { registrationId: string; qrToken?: string | null }[];
  /** Send Aram's ticket email (see usesAramEmail) */
  email: boolean;
  /**
   * Which sends to do (default both). The confirmation page asks for each ticket's WhatsApp and the
   * booking email in separate requests, so each request stays small and they all run at once.
   */
  channels?: ('whatsapp' | 'email')[];
}): Promise<BookingDeliveryResult> {
  const { eventId } = input;
  const tickets = input.tickets.filter((t): t is { registrationId: string; qrToken: string } => Boolean(t.qrToken));
  const result: BookingDeliveryResult = { whatsapp: {}, email: input.email && tickets.length ? 'failed' : 'skipped' };
  if (!tickets.length) return result;
  const channels = input.channels ?? ['whatsapp', 'email'];

  const sendWhatsApp = async () => {
    if (!whatsappTicketsEnabled()) {
      for (const t of tickets) result.whatsapp[t.registrationId] = 'skipped';
      return;
    }
    // Every ticket's message at once: one after another, the 8th ticket waited for the first 7.
    await Promise.all(tickets.map(async (t) => {
      try {
        if (!(await claim(t.registrationId, 'whatsapp'))) {
          result.whatsapp[t.registrationId] = await busyReason(t.registrationId, 'whatsapp');
          return;
        }
        let outcome = await sendTicketWhatsApp({ eventId, registrationId: t.registrationId, qrToken: t.qrToken });
        if (outcome === 'failed') outcome = await sendTicketWhatsApp({ eventId, registrationId: t.registrationId, qrToken: t.qrToken });
        // No phone (or WhatsApp switched off) will not get better on retry: mark it done.
        const done = outcome === 'sent' || outcome === 'no_phone' || outcome === 'not_configured';
        await finish(t.registrationId, 'whatsapp', done);
        result.whatsapp[t.registrationId] = outcome === 'sent' ? 'sent' : done ? 'skipped' : 'failed';
        if (outcome === 'failed' || outcome === 'no_phone') await logFailure(eventId, t.registrationId, 'whatsapp', outcome);
      } catch (error) {
        console.error('[ticket-delivery] whatsapp', (error as Error)?.message);
        result.whatsapp[t.registrationId] = 'failed';
      }
    }));
  };

  const sendEmail = async () => {
    if (!input.email) {
      // Not Aram's email to send (the event's own email integration sends it): nothing left to do.
      for (const t of tickets) await finish(t.registrationId, 'email', true);
      return;
    }
    try {
      // The booking's email is claimed on the ticket its invoice belongs to (else the first), and
      // that ticket leads the email, which is where the email looks up the invoice.
      const { data: inv } = await createAdminClient()
        .from('payment_invoices')
        .select('access_token, registration_id')
        .in('registration_id', tickets.map((t) => t.registrationId))
        .limit(1)
        .maybeSingle();
      const lead = (inv?.registration_id as string | undefined) ?? tickets[0].registrationId;
      const ordered = [...tickets].sort((a, b) => Number(b.registrationId === lead) - Number(a.registrationId === lead));
      const invoiceUrl = inv?.access_token ? `/invoices/${inv.access_token}` : null;
      if (!(await claim(lead, 'email'))) {
        result.email = await busyReason(lead, 'email');
        // The booking's email already went: the other tickets are done too.
        if (result.email === 'already_sent') {
          for (const t of ordered) if (t.registrationId !== lead) await finish(t.registrationId, 'email', true);
        }
        return;
      }
      const sent =
        ordered.length > 1
          ? await sendBookingTicketsEmail({ eventId, tickets: ordered.map((t) => ({ registrationId: t.registrationId, qrToken: t.qrToken })), invoiceUrl })
          : await sendTicketEmail({ eventId, registrationId: lead, qrToken: ordered[0].qrToken, invoiceUrl });
      await finish(lead, 'email', sent);
      // One email carries every ticket: mark the others too, so none is retried on its own.
      if (sent) for (const t of ordered) if (t.registrationId !== lead) await finish(t.registrationId, 'email', true);
      result.email = sent ? 'sent' : 'failed';
      if (!sent) await logFailure(eventId, lead, 'email', 'send_failed');
    } catch (error) {
      console.error('[ticket-delivery] email', (error as Error)?.message);
      result.email = 'failed';
    }
  };

  await Promise.allSettled([
    channels.includes('whatsapp') ? sendWhatsApp() : Promise.resolve(),
    channels.includes('email') ? sendEmail() : Promise.resolve(),
  ]);
  if (!channels.includes('email')) result.email = 'skipped';
  return result;
}
