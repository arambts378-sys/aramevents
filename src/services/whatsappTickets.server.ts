import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { ticketImageUrl } from '@/lib/whatsapp/ticketImageLink';
import { eventWhen } from '@/services/purchaseEmails.server';

/*
 * Tickets on WhatsApp, sent from Aram's WhatsApp Business number through Interakt's API (HTTPS
 * only, so it works on Cloudflare Workers). Attendees get it when they tick "Also send my ticket
 * on WhatsApp" on the registration form.
 *
 * WhatsApp only lets businesses start a chat with a template Meta has approved. Create one in
 * Interakt > Templates (or WhatsApp Manager, then Sync in Interakt):
 *   Category: Utility        Header: Image        Footer: Aram Events · Your entry pass
 *   Body:     Hi {{1}}, you're in! 🎟️
 *
 *             Your ticket for *{{2}}* is confirmed.
 *
 *             📅 *When:* {{3}}
 *             📍 *Where:* {{4}}
 *             🎫 *Ticket ID:* {{5}}
 *
 *             Show the QR code on your ticket above at the entrance for quick entry. See you there!
 * The header image is the attendee's designed ticket card with their QR code (see TicketCard.tsx).
 * The body must keep these five values in this order.
 */

const INTERAKT_MESSAGE_URL = 'https://api.interakt.ai/v1/public/message/';

interface WhatsAppConfig {
  apiKey: string;
  template: string;
  language: string;
  defaultCountryCode: string;
  publicBaseUrl: string;
}

function config(): WhatsAppConfig | null {
  const apiKey = process.env.INTERAKT_API_KEY?.trim();
  const template = process.env.WHATSAPP_TICKET_TEMPLATE?.trim();
  const publicBaseUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  if (!apiKey || !template || !publicBaseUrl) return null;
  return {
    apiKey,
    template,
    language: process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en',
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

// Country calling codes are prefix-free: 1 and 7 are one digit, these are two, every other is three.
const TWO_DIGIT_CODES = new Set(
  '20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98'.split(' '),
);

/** Splits 919876543210 into { countryCode: '+91', phoneNumber: '9876543210' }, as Interakt wants. */
export function splitWhatsAppNumber(international: string): { countryCode: string; phoneNumber: string } {
  const length = international[0] === '1' || international[0] === '7' ? 1 : TWO_DIGIT_CODES.has(international.slice(0, 2)) ? 2 : 3;
  return { countryCode: `+${international.slice(0, length)}`, phoneNumber: international.slice(length) };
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
      db.from('registrations').select('registration_number, person_id').eq('id', input.registrationId).maybeSingle(),
      db.from('events').select('name, start_date, start_time, end_time, location').eq('id', input.eventId).maybeSingle(),
    ]);
    if (!reg || !event) return 'failed';
    const { data: person } = await db.from('people').select('first_name, phone').eq('id', reg.person_id).maybeSingle();
    const to = toWhatsAppNumber(person?.phone, cfg.defaultCountryCode);
    if (!to) return 'no_phone';

    // Interakt fetches the header image from a public link, so give it a signed one to our ticket card.
    const imageUrl = ticketImageUrl(cfg.publicBaseUrl, {
      eventId: input.eventId,
      registrationId: input.registrationId,
      token: input.qrToken,
    });
    if (!imageUrl) throw new Error('No signing secret set, so the ticket image link cannot be made');

    const res = await fetch(INTERAKT_MESSAGE_URL, {
      method: 'POST',
      // The key from Interakt > Settings > Developer Settings is already encoded: send it as is.
      headers: { Authorization: `Basic ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...splitWhatsAppNumber(to),
        callbackData: `registration:${input.registrationId}`,
        type: 'Template',
        template: {
          name: cfg.template,
          languageCode: cfg.language,
          headerValues: [imageUrl],
          bodyValues: [
            param(person?.first_name, 'there'),
            param(event.name, 'your event'),
            param(eventWhen(event), 'To be announced'),
            param(event.location, 'To be announced'),
            param(reg.registration_number, '-'),
          ],
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { result?: boolean; message?: string };
    if (!res.ok || data.result === false) {
      throw new Error(`Interakt send failed (${res.status}): ${data.message ?? 'unknown error'}`);
    }
    return 'sent';
  } catch (err) {
    console.error('[whatsapp] ticket message failed', { registration: input.registrationId, message: (err as Error)?.message });
    return 'failed';
  }
}
