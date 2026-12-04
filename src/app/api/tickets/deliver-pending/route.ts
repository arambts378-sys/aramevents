import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { qrCredentialsService } from '@/services/qrCredentials';
import { deliverBookingTickets, usesAramEmail } from '@/services/ticketDelivery.server';

/**
 * The safety net for ticket sending: called every minute by a database timer (pg_cron, see the
 * ticket_delivery_cron migration), it sends every paid ticket whose WhatsApp message or email has
 * not gone out, whatever cut the first tries short. Sending is claimed per ticket, so nothing goes
 * twice, and a channel stops after 5 failed tries.
 *
 * Auth: the timer sends a random key that lives only in the database (Supabase Vault) as
 * x-delivery-key; the database checks it (ticket_delivery_key_valid), so it is never copied anywhere.
 */

const BOOKINGS_PER_RUN = 10;

export async function POST(req: NextRequest) {
  const given = req.headers.get('x-delivery-key') ?? '';
  const db = createAdminClient();
  const { data: valid } = given.length === 64 ? await db.rpc('ticket_delivery_key_valid', { p_key: given }) : { data: false };
  if (valid !== true) return NextResponse.json({ ok: false }, { status: 401 });

  const { data: pending, error } = await db.rpc('pending_ticket_deliveries', { p_limit: 100 });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const rows = (pending ?? []) as { registration_id: string; event_id: string; payment_order_id: string | null }[];

  // One booking (payment order) at a time: its tickets share one email.
  const bookings = new Map<string, { eventId: string; ids: string[] }>();
  for (const row of rows) {
    const key = `${row.event_id}:${row.payment_order_id ?? row.registration_id}`;
    const booking = bookings.get(key) ?? { eventId: row.event_id, ids: [] };
    booking.ids.push(row.registration_id);
    bookings.set(key, booking);
  }

  const results = [];
  for (const [key, booking] of [...bookings.entries()].slice(0, BOOKINGS_PER_RUN)) {
    // The whole booking, so the email lists every ticket even if only some were pending.
    const orderId = key.split(':')[1];
    const { data: all } = await db
      .from('registrations')
      .select('id')
      .eq('event_id', booking.eventId)
      .eq('metadata->>payment_order_id', orderId)
      .is('cancelled_at', null)
      .order('registration_number');
    const ids = all?.length ? all.map((r) => r.id as string) : booking.ids;
    const tickets = [];
    for (const id of ids) {
      const qrToken = await qrCredentialsService.ticketToken(booking.eventId, id).catch(() => null);
      if (qrToken) tickets.push({ registrationId: id, qrToken });
    }
    const outcome = await deliverBookingTickets({ eventId: booking.eventId, tickets, email: await usesAramEmail(booking.eventId, true) });
    results.push({ order: orderId, ...outcome });
  }
  if (results.length) console.log('[ticket-delivery] retry run', JSON.stringify(results));
  return NextResponse.json({ ok: true, bookings: results.length });
}
