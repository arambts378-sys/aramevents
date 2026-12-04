import 'server-only';
import { ImageResponse } from 'next/og';
import QRCode from 'qrcode';
import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { cleanLocation } from '@/lib/events/cleanLocation';
import { resolveWebsiteTheme } from '@/lib/events/websiteTheme';
import { TICKET_IMAGE_WIDTH, WebsiteTicketCard, websiteTicketHeight, type WebsiteTicketData } from './WebsiteTicketCard';

/*
 * One ticket image for every channel: the confirmation page (and its downloads), the ticket email
 * and WhatsApp all show exactly this picture, so the ticket looks the same everywhere.
 */

type FontSpec = { name: string; data: ArrayBuffer; weight: 400 | 600 | 700; style: 'normal' };
const FONT_WEIGHTS = [400, 600, 700] as const;
let fontCache: FontSpec[] | null = null;

/**
 * Inter from Google Fonts as TrueType (what the renderer reads), kept per server instance once
 * loaded. Only finished results are shared: on Cloudflare Workers a request that waits on a
 * promise another request started can stall forever, which silently stopped ticket emails.
 */
async function loadFonts(): Promise<FontSpec[]> {
  if (fontCache) return fontCache;
  const fonts = await Promise.all(
    FONT_WEIGHTS.map(async (weight) => {
      try {
        const css = await fetch(`https://fonts.googleapis.com/css2?family=Inter:wght@${weight}&display=swap`).then((r) => r.text());
        const url = css.match(/src: url\(([^)]+)\) format\('(?:truetype|opentype)'\)/)?.[1];
        if (!url) return null;
        const data = await fetch(url).then((r) => r.arrayBuffer());
        return { name: 'Inter', data, weight, style: 'normal' as const };
      } catch {
        return null;
      }
    }),
  );
  const loaded = fonts.filter((f): f is FontSpec => f !== null);
  if (loaded.length === FONT_WEIGHTS.length) fontCache = loaded;
  return loaded;
}

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());

function formatDate(date: string | null | undefined) {
  if (!date) return '';
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function formatTime(time: string | null | undefined) {
  if (!time) return '';
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h)) return '';
  return new Date(2000, 0, 1, h, m || 0).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

/** Everything printed on one ticket, from the database. Null if the ticket does not exist. */
export async function loadTicketImageData(input: { eventId: string; registrationId: string; token: string }): Promise<WebsiteTicketData | null> {
  const db = createAdminClient();
  const [{ data: reg }, { data: event }] = await Promise.all([
    db.from('registrations').select('registration_number, person_id, metadata, event_id, ticket_type_id, distance_category_id').eq('id', input.registrationId).maybeSingle(),
    db.from('events').select('name, type, format, start_date, end_date, start_time, end_time, timezone, location, website').eq('id', input.eventId).maybeSingle(),
  ]);
  if (!reg || !event || reg.event_id !== input.eventId) return null;

  const [{ data: person }, { data: ticketType }, { data: category }] = await Promise.all([
    db.from('people').select('email').eq('id', reg.person_id).maybeSingle(),
    reg.ticket_type_id ? db.from('event_ticket_types').select('name').eq('id', reg.ticket_type_id).maybeSingle() : Promise.resolve({ data: null }),
    reg.distance_category_id
      ? db.from('walkathon_distance_categories').select('name').eq('id', reg.distance_category_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const website = (event.website ?? null) as { published?: unknown; draft?: unknown } | null;
  const theme = resolveWebsiteTheme(website?.published ?? website?.draft ?? null);
  const brand = isHex(theme?.colors?.primary) ? theme.colors.primary.trim() : '#5A3DE0';
  const notch = isHex(theme?.colors?.background) ? theme.colors.background.trim() : '#F5F4F7';

  const metadata = (reg.metadata ?? {}) as { seat_label?: string; ticket_type_name?: string };
  const start = event.start_date ? new Date(`${event.start_date}T00:00:00`) : null;
  const validStart = start && !Number.isNaN(start.getTime());
  const dateLabel = formatDate(event.start_date) || 'Date to be announced';
  const endLabel = event.end_date && event.end_date !== event.start_date ? formatDate(event.end_date) : '';
  const time = [formatTime(event.start_time), formatTime(event.end_time)].filter(Boolean).join(' – ');

  return {
    type: event.type || 'Event',
    eventName: event.name || 'Event ticket',
    // Tickets show the ticket type only (no row or seat number)
    ticketName: metadata.ticket_type_name || ticketType?.name || null,
    monthShort: validStart ? start!.toLocaleDateString('en-IN', { month: 'short' }) : 'TBA',
    dayNum: validStart ? String(start!.getDate()) : '–',
    dateLine: endLabel ? `${dateLabel} – ${endLabel}` : dateLabel,
    timeLine: time ? `${time}${event.timezone === 'Asia/Kolkata' ? ' IST' : ''}` : 'Time to be announced',
    venue: cleanLocation(event.location) || (event.format === 'Virtual' ? 'Online' : 'Venue to be announced'),
    distance: event.type === 'Walkathon' && category?.name ? String(category.name) : null,
    registrationNumber: reg.registration_number,
    email: person?.email ?? null,
    qrDataUrl: await QRCode.toDataURL(input.token, { width: 336, margin: 0, errorCorrectionLevel: 'H', color: { dark: '#16151A', light: '#FFFFFF' } }),
    brand,
    notch,
  };
}

// Ticket images are drawn one at a time per server instance: two at once (a page showing two
// tickets, or a booking emailing several) ran a Cloudflare Worker out of memory (error 1102).
let renderQueue: Promise<unknown> = Promise.resolve();

// A drawn ticket is kept in storage under a name only its own contents produce, so the page, the
// email and WhatsApp's download of it all reuse one drawing instead of each drawing it again.
const CACHE_BUCKET = 'event-flyers';
const cachePath = (data: WebsiteTicketData) => `tickets/${createHash('sha256').update(JSON.stringify(data)).digest('hex')}.png`;

/** The ticket as PNG bytes: from storage when drawn before, otherwise drawn now and stored. */
async function drawTicketPng(data: WebsiteTicketData): Promise<ArrayBuffer> {
  const path = cachePath(data);
  const storage = createAdminClient().storage.from(CACHE_BUCKET);
  try {
    const { data: hit } = await storage.download(path);
    if (hit) return await hit.arrayBuffer();
  } catch {
    // Not stored yet (or storage is down): draw it.
  }
  const png = await drawFreshTicketPng(data);
  try {
    await storage.upload(path, png, { contentType: 'image/png', upsert: true });
  } catch (error) {
    console.error('[ticket-image] could not store the drawn ticket', (error as Error)?.message);
  }
  return png;
}

/** Waits for the render before it, but never more than a few seconds (see renderQueue). */
function waitTurn(previous: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 8000);
  });
  return Promise.race([previous.then(() => undefined, () => undefined), timeout]).finally(() => clearTimeout(timer));
}

async function drawFreshTicketPng(data: WebsiteTicketData): Promise<ArrayBuffer> {
  const fonts = await loadFonts();
  const previous = renderQueue;
  let finished!: () => void;
  renderQueue = new Promise<void>((resolve) => {
    finished = resolve;
  });
  try {
    // The wait is capped: if the render before belongs to another request, Workers may never let
    // this one see it finish, and the ticket (and its email) must not hang on that.
    await waitTurn(previous);
    const res = new ImageResponse(<WebsiteTicketCard d={data} />, {
      width: TICKET_IMAGE_WIDTH,
      height: websiteTicketHeight(data),
      fonts,
    });
    return await res.arrayBuffer();
  } finally {
    finished();
  }
}

/**
 * The ticket's picture if it was already drawn and stored, else null. Never draws: drawing needs
 * a lot of memory, and doing it inside the request that sends tickets got that request killed.
 */
export async function storedTicketPng(input: { eventId: string; registrationId: string; token: string }): Promise<Uint8Array | null> {
  try {
    const data = await loadTicketImageData(input);
    if (!data) return null;
    const { data: hit } = await createAdminClient().storage.from(CACHE_BUCKET).download(cachePath(data));
    return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** The ticket as a PNG response. */
export async function renderTicketImage(data: WebsiteTicketData, headers?: Record<string, string>) {
  const png = await drawTicketPng(data);
  return new Response(png, { headers: { 'Content-Type': 'image/png', ...(headers ?? {}) } });
}

/** The ticket as PNG bytes (for email attachments), or null if it does not exist. */
export async function ticketImagePng(input: { eventId: string; registrationId: string; token: string }): Promise<Uint8Array | null> {
  const data = await loadTicketImageData(input);
  if (!data) return null;
  const res = await renderTicketImage(data);
  return new Uint8Array(await res.arrayBuffer());
}
