import crypto from 'crypto';

/*
 * Signed, expiring links to a ticket's image (the designed ticket card with its QR code).
 *
 * Erixon (our WhatsApp provider) only takes a template's header image as a public URL, which
 * it and Meta download once when the message is sent. The link carries the ticket token, so it
 * is signed (only links we made render) and expires (an old link stops working).
 */

const LINK_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface TicketImageRef {
  registrationId: string;
  eventId: string;
  token: string;
}

function secret(): string | null {
  const value =
    process.env.QR_SIGNING_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (value) return value;
  return process.env.NODE_ENV === 'production' ? null : 'arambts-dev-whatsapp-ticket-link';
}

function sign(ref: TicketImageRef, expires: number, key: string) {
  return crypto
    .createHmac('sha256', key)
    .update(`whatsapp-ticket:${expires}:${ref.eventId}:${ref.registrationId}:${ref.token}`)
    .digest('base64url');
}

/** The public URL of a ticket's image, or null when no signing secret is set. */
export function ticketImageUrl(baseUrl: string, ref: TicketImageRef, now = Date.now(), ttlSeconds = LINK_TTL_SECONDS): string | null {
  const key = secret();
  if (!key) return null;
  const expires = Math.floor(now / 1000) + ttlSeconds;
  const params = new URLSearchParams({
    e: ref.eventId,
    r: ref.registrationId,
    t: ref.token,
    x: String(expires),
    s: sign(ref, expires, key),
  });
  // Ends in .png so services that guess the type from the address treat it as an image.
  return `${baseUrl.replace(/\/+$/, '')}/api/whatsapp/ticket-image/ticket.png?${params.toString()}`;
}

/** What a link made by ticketImageUrl points to, or null if it was altered or has expired. */
export function verifyTicketImageLink(params: URLSearchParams, now = Date.now()): TicketImageRef | null {
  const key = secret();
  const ref = { eventId: params.get('e') ?? '', registrationId: params.get('r') ?? '', token: params.get('t') ?? '' };
  const expires = Number(params.get('x'));
  const signature = params.get('s');
  if (!key || !ref.eventId || !ref.registrationId || !ref.token || !signature || !Number.isInteger(expires)) return null;
  if (expires < Math.floor(now / 1000)) return null;
  const expected = Buffer.from(sign(ref, expires, key));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return ref;
}
