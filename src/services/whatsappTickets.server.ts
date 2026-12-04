import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { ticketImageUrl } from '@/lib/whatsapp/ticketImageLink';
import { prepareTicketImage } from '@/lib/tickets/prepareTicketImage.server';
import { eventWhen } from '@/services/purchaseEmails.server';
import { defaultTemplateLanguage, sendWhatsAppTemplate, whatsappProvider } from '@/lib/whatsapp/provider';

/*
 * Tickets on WhatsApp, sent from Aram's WhatsApp Business number through Erixon (see
 * lib/whatsapp/provider.ts; HTTPS only, so it works on Cloudflare Workers). Attendees get it when
 * they tick "Also send my ticket on WhatsApp" on the form.
 *
 * WhatsApp only lets businesses start a chat with a template Meta has approved:
 *   Name: event_ticket   Category: Utility   Header: Image   Footer: Aram Events · Your entry pass
 *
 * Template body (four values; no attendee name on tickets):
 *   You're in! 🎟️
 *
 *   Your ticket for *{{1}}* is confirmed.
 *
 *   📅 *When:* {{2}}
 *   📍 *Where:* {{3}}
 *   🎫 *Ticket:* {{4}}
 *
 *   Show the QR code on your ticket above at the entrance for quick entry. See you there!
 *
 * The header image is the designed ticket card with its QR code (see TicketCard.tsx).
 */

interface WhatsAppConfig {
  template: string;
  language: string;
  defaultCountryCode: string;
  publicBaseUrl: string;
}

function config(): WhatsAppConfig | null {
  const provider = whatsappProvider();
  const template = process.env.WHATSAPP_TICKET_TEMPLATE?.trim();
  const publicBaseUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  if (!provider || !template || !publicBaseUrl) return null;
  return {
    template,
    language: process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || defaultTemplateLanguage(),
    defaultCountryCode: (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '91').replace(/\D/g, ''),
    publicBaseUrl,
  };
}

/** Whether Aram's WhatsApp number is set up, so the form can offer it. */
export function whatsappTicketsEnabled() {
  return config() !== null;
}

/** True for the opt-in as it arrives from the form (boolean) or a saved checkout ('yes'). */
export function isWhatsAppOptIn(value: unknown) {
  return value === true || value === 'yes' || value === 'true';
}

/**
 * The number in the digits-only international form (919876543210), or null.
 * A 10-digit number without a country code gets the default one (India unless set otherwise).
 */
export function toWhatsAppNumber(phone: unknown, defaultCountryCode = '91'): string | null {
  if (typeof phone !== 'string') return null;
  const trimmed = phone.trim();
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  if (trimmed.startsWith('+')) {
    // Already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = defaultCountryCode + digits.slice(1);
  } else if (digits.length === 10) {
    digits = defaultCountryCode + digits;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Template values cannot contain new lines, tabs or more than four spaces in a row, or be empty. */
function param(value: unknown, fallback: string) {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return (text || fallback).slice(0, 200);
}

export type WhatsAppTicketResult = 'sent' | 'not_configured' | 'no_phone' | 'failed';

/**
 * Sends an attendee their ticket on WhatsApp: the QR code as the image, with the event details.
 * `qrToken` is the raw ticket token. Never throws: returns what happened.
 */
export async function sendTicketWhatsApp(input: {
  eventId: string;
  registrationId: string;
  qrToken: string;
}): Promise<WhatsAppTicketResult> {
  const cfg = config();
  if (!cfg) return 'not_configured';
  try {
    const db = createAdminClient();
    const [{ data: reg }, { data: event }] = await Promise.all([
      db.from('registrations').select('registration_number, person_id, metadata').eq('id', input.registrationId).maybeSingle(),
      db.from('events').select('name, start_date, start_time, end_time, location').eq('id', input.eventId).maybeSingle(),
    ]);
    if (!reg || !event) return 'failed';
    const { data: person } = await db.from('people').select('first_name, last_name, email, phone').eq('id', reg.person_id).maybeSingle();
    const to = toWhatsAppNumber(person?.phone, cfg.defaultCountryCode);
    if (!to) return 'no_phone';

    // The provider fetches the header image from a public link, so give it a signed one to our ticket card.
    const imageUrl = ticketImageUrl(cfg.publicBaseUrl, {
      eventId: input.eventId,
      registrationId: input.registrationId,
      token: input.qrToken,
    });
    if (!imageUrl) throw new Error('No signing secret set, so the ticket image link cannot be made');
    // Draw and store the picture first: Meta downloads it after accepting the message, and a failed
    // download loses the message without telling us. Not ready means try again later, not send.
    if (!(await prepareTicketImage(imageUrl))) {
      console.error('[whatsapp] ticket image not ready, not sending yet', { registration: input.registrationId });
      return 'failed';
    }

    // "Tier 1 (ARAM-REG-…)": the ticket type and its own ticket ID, no seat number.
    const typeName = (reg.metadata as { ticket_type_name?: string } | null)?.ticket_type_name;
    const ticket = typeName ? `${typeName} (${reg.registration_number})` : reg.registration_number;
    const when = param(eventWhen(event), 'To be announced');
    const where = param(event.location, 'To be announced');
    const bodyValues = [param(event.name, 'your event'), when, where, param(ticket, '-')];

    await sendWhatsAppTemplate({
      to,
      template: cfg.template,
      language: cfg.language,
      headerImage: imageUrl,
      bodyValues,
      contact: { first_name: person?.first_name, last_name: person?.last_name, email: person?.email },
    });
    return 'sent';
  } catch (err) {
    console.error('[whatsapp] ticket message failed', { registration: input.registrationId, message: (err as Error)?.message });
    return 'failed';
  }
}
