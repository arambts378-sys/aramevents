import { NextRequest, NextResponse } from 'next/server';
import { ImageResponse } from 'next/og';
import QRCode from 'qrcode';
import { createAdminClient } from '@/lib/supabase/admin';
import { eventCoverImage } from '@/lib/events/coverImage';
import { verifyTicketImageLink } from '@/lib/whatsapp/ticketImageLink';
import { formatPaiseToINR } from '@/services/ticketService';
import { TICKET_CARD_SIZE, TicketCard } from '@/lib/whatsapp/TicketCard';

/**
 * The ticket card image in a WhatsApp ticket. Interakt downloads it from here when it sends the
 * message, so this is public, but only renders links we signed (see ticketImageLink.ts).
 */

type FontSpec = { name: string; data: ArrayBuffer; weight: 600 | 700; style: 'normal' };

const FONT_SOURCES = [
  { name: 'Inter', family: 'Inter', weight: 600 as const },
  { name: 'Inter', family: 'Inter', weight: 700 as const },
  { name: 'Playfair', family: 'Playfair Display', weight: 700 as const },
];
let fontCache: Promise<FontSpec[]> | null = null;

/** Google Fonts as TrueType (what the renderer reads). Without them the card falls back to the default font. */
function loadFonts(): Promise<FontSpec[]> {
  fontCache ??= Promise.all(
    FONT_SOURCES.map(async (f) => {
      try {
        const css = await fetch(
          `https://fonts.googleapis.com/css2?family=${encodeURIComponent(f.family)}:wght@${f.weight}&display=swap`,
        ).then((r) => r.text());
        const url = css.match(/src: url\(([^)]+)\) format\('(?:truetype|opentype)'\)/)?.[1];
        if (!url) return null;
        const data = await fetch(url).then((r) => r.arrayBuffer());
        return { name: f.name, data, weight: f.weight, style: 'normal' as const };
      } catch {
        return null;
      }
    }),
  ).then((fonts) => {
    const loaded = fonts.filter((f): f is FontSpec => f !== null);
    if (loaded.length < FONT_SOURCES.length) fontCache = null; // try again next time
    return loaded;
  });
  return fontCache;
}

const MAX_POSTER_BYTES = 4 * 1024 * 1024;

/**
 * The event poster as a data URL, or null. The renderer only reads PNG and JPEG, and a slow or
 * huge image must not hold up the ticket, so anything else is skipped and the card goes without.
 */
async function loadPoster(url: string | null): Promise<string | null> {
  if (!url) return null;
  // Posters in Supabase Storage are often phone photos of several MB: ask Supabase for a small copy.
  const resized = url.includes('/storage/v1/object/public/')
    ? `${url.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/').split('?')[0]}?width=1000&height=600&resize=cover&quality=80`
    : null;
  return (resized && (await fetchPoster(resized))) || fetchPoster(url);
}

async function fetchPoster(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { Accept: 'image/jpeg, image/png' }, signal: AbortSignal.timeout(4000) });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!res.ok || (type !== 'image/png' && type !== 'image/jpeg')) return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > MAX_POSTER_BYTES) return null;
    return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
  } catch {
    return null;
  }
}

function formatDate(date: string | null) {
  if (!date) return 'To be announced';
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function formatTime(start: string | null, end: string | null) {
  const one = (t: string | null) => {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return new Date(2000, 0, 1, h, m || 0).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  };
  return [one(start), one(end)].filter(Boolean).join(' – ') || 'To be announced';
}

export async function GET(req: NextRequest) {
  const ref = verifyTicketImageLink(req.nextUrl.searchParams);
  if (!ref) return new NextResponse('Not found', { status: 404 });

  const db = createAdminClient();
  const [{ data: reg }, { data: event }] = await Promise.all([
    db
      .from('registrations')
      .select('registration_number, metadata, event_id, ticket_type_id, distance_category_id')
      .eq('id', ref.registrationId)
      .maybeSingle(),
    db.from('events').select('name, start_date, start_time, end_time, location, flyer_url, website').eq('id', ref.eventId).maybeSingle(),
  ]);
  if (!reg || !event || reg.event_id !== ref.eventId) return new NextResponse('Not found', { status: 404 });
  const [{ data: ticketType }, { data: category }] = await Promise.all([
    reg.ticket_type_id
      ? db.from('event_ticket_types').select('name, price_amount').eq('id', reg.ticket_type_id).maybeSingle()
      : Promise.resolve({ data: null }),
    reg.distance_category_id
      ? db.from('walkathon_distance_categories').select('name').eq('id', reg.distance_category_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const [qrDataUrl, fonts, posterDataUrl] = await Promise.all([
    QRCode.toDataURL(ref.token, { errorCorrectionLevel: 'H', margin: 1, width: 800 }),
    loadFonts(),
    loadPoster(eventCoverImage(event.flyer_url, event.website)),
  ]);
  const metadata = (reg.metadata ?? {}) as { ticket_type_name?: string; seat_row?: string; seat_number?: number };
  const price = Number(ticketType?.price_amount) || 0;

  return new ImageResponse(
    (
      <TicketCard
        data={{
          eventName: event.name || 'Your event',
          date: formatDate(event.start_date),
          time: formatTime(event.start_time, event.end_time),
          venue: (event.location || 'To be announced').replace(/\s+/g, ' ').trim(),
          ticketName: metadata.ticket_type_name ?? ticketType?.name ?? null,
          seat: metadata.seat_row && metadata.seat_number ? `Row ${metadata.seat_row} · Seat ${metadata.seat_number}` : null,
          category: category?.name ?? null,
          pricePaid: price > 0 ? formatPaiseToINR(price) : null,
          registrationNumber: reg.registration_number,
          qrDataUrl,
          posterDataUrl,
        }}
      />
    ),
    {
      ...TICKET_CARD_SIZE,
      fonts,
      headers: { 'Cache-Control': 'private, max-age=3600', 'X-Robots-Tag': 'noindex' },
    },
  );
}
