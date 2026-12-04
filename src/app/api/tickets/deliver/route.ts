import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { qrCredentialsService } from '@/services/qrCredentials';
import { deliverBookingTickets, usesAramEmail } from '@/services/ticketDelivery.server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TICKETS = 200;

const sameToken = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Sends a just-booked booking's tickets (WhatsApp per ticket, one email with all of them) that have
 * not gone out yet. Called by the confirmation page right after booking, as an ordinary request
 * that runs to the end: the server's own send after the response can be cut off by Cloudflare.
 * Public, but each ticket must come with its own QR token (only the buyer has them), and nothing
 * is ever sent twice (see ticketDelivery.server.ts).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { eventId?: unknown; tickets?: unknown; channel?: unknown };
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  // One piece only ('whatsapp' for the tickets given, or the booking 'email'), else both.
  const channels: ('whatsapp' | 'email')[] | undefined = body.channel === 'whatsapp' || body.channel === 'email' ? [body.channel] : undefined;
  const list = Array.isArray(body.tickets) ? body.tickets.slice(0, MAX_TICKETS) : [];
  const wanted = list
    .map((t) => t as { registrationId?: unknown; token?: unknown })
    .filter((t): t is { registrationId: string; token: string } => typeof t.registrationId === 'string' && UUID.test(t.registrationId) && typeof t.token === 'string' && t.token.length > 0 && t.token.length < 512);
  if (!UUID.test(eventId) || !wanted.length) return NextResponse.json({ ok: false, error: 'Nothing to send.' }, { status: 400 });

  const db = createAdminClient();
  const { data: regs } = await db
    .from('registrations')
    .select('id, event_id, person_id, metadata')
    .in('id', wanted.map((t) => t.registrationId));
  const byId = new Map((regs ?? []).map((r) => [r.id as string, r]));

  // Every ticket must be this event's, the same buyer's, and come with its real QR token.
  const tickets: { registrationId: string; qrToken: string }[] = [];
  let personId: string | null = null;
  for (const t of wanted) {
    const reg = byId.get(t.registrationId);
    if (!reg || reg.event_id !== eventId) continue;
    if (personId && reg.person_id !== personId) continue;
    const real = await qrCredentialsService.ticketToken(eventId, t.registrationId).catch(() => null);
    if (!real || !sameToken(real, t.token)) continue;
    personId = reg.person_id as string;
    tickets.push({ registrationId: t.registrationId, qrToken: real });
  }
  if (!tickets.length) return NextResponse.json({ ok: false, error: 'Tickets not found.' }, { status: 404 });

  const paid = Boolean((byId.get(tickets[0].registrationId)?.metadata as { payment_order_id?: string } | null)?.payment_order_id);
  const result = await deliverBookingTickets({ eventId, tickets, email: await usesAramEmail(eventId, paid), channels });
  return NextResponse.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
}
