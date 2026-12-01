import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseSeatMap, seatKeysFrom, type SeatMap } from '@/lib/seating/seatMap';

/*
 * Reserved seating on the server: which seats are taken, holding seats while a buyer pays, and
 * booking them (see the seat_selection migration for the rules the database enforces).
 */

/** Minutes a seat stays held while the buyer fills in details. Extended when payment starts. */
export const SEAT_HOLD_MINUTES = 10;
/** Minutes a seat stays held once the buyer starts paying */
export const SEAT_PAYMENT_HOLD_MINUTES = 20;

const PAGE = 1000;

export async function loadSeatMap(eventId: string): Promise<SeatMap | null> {
  const db = createAdminClient();
  const { data } = await db.from('events').select('seat_map').eq('id', eventId).maybeSingle();
  return parseSeatMap((data as { seat_map?: unknown } | null)?.seat_map);
}

/**
 * Seats nobody else can pick right now: booked (by an active registration) or held by another
 * buyer whose hold has not run out. Seats held by `ownToken` are returned separately.
 */
export async function seatStatus(eventId: string, ownToken?: string | null) {
  const db = createAdminClient();
  const rows: { seat_key: string; status: string; hold_token: string | null; held_until: string | null; registration_id: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('event_seat_holds')
      .select('seat_key, status, hold_token, held_until, registration_id')
      .eq('event_id', eventId)
      .order('seat_key')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  // A booking that was later cancelled frees its seat.
  const bookedRegistrations = rows.filter((r) => r.status === 'booked' && r.registration_id).map((r) => r.registration_id as string);
  const active = new Set<string>();
  for (let i = 0; i < bookedRegistrations.length; i += 200) {
    const { data } = await db
      .from('registrations')
      .select('id')
      .in('id', bookedRegistrations.slice(i, i + 200))
      .in('status', ['pending', 'confirmed']);
    for (const r of data ?? []) active.add(r.id);
  }

  const now = Date.now();
  const taken: string[] = [];
  const mine: string[] = [];
  let heldUntil: string | null = null;
  for (const r of rows) {
    if (r.status === 'booked') {
      if (r.registration_id && active.has(r.registration_id)) taken.push(r.seat_key);
    } else if (r.held_until && Date.parse(r.held_until) > now) {
      if (ownToken && r.hold_token === ownToken) {
        mine.push(r.seat_key);
        heldUntil = r.held_until;
      } else {
        taken.push(r.seat_key);
      }
    }
  }
  return { taken, mine, heldUntil };
}

export type HoldResult = { ok: true; heldUntil: string } | { ok: false; error: string; taken?: boolean };

/** Holds `seatKeys` for the buyer with `holdToken`, letting go of any other seats it held. */
export async function holdSeats(input: {
  eventId: string;
  ticketTypeId: string;
  seatKeys: unknown;
  holdToken: unknown;
  minutes?: number;
}): Promise<HoldResult> {
  const keys = seatKeysFrom(input.seatKeys);
  if (!keys.length) return { ok: false, error: 'Choose your seats first.' };
  if (typeof input.holdToken !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(input.holdToken)) {
    return { ok: false, error: 'Please reload the page and choose your seats again.' };
  }
  const db = createAdminClient();
  const { data, error } = await db.rpc('hold_event_seats', {
    p_event_id: input.eventId,
    p_ticket_type_id: input.ticketTypeId,
    p_seat_keys: keys,
    p_hold_token: input.holdToken,
    p_minutes: input.minutes ?? SEAT_HOLD_MINUTES,
  });
  if (error) {
    // Lost a race for a seat (SEATS_TAKEN), or two buyers created the same hold row at once.
    if (error.message?.includes('SEATS_TAKEN') || error.code === '23505') {
      return { ok: false, taken: true, error: 'Sorry, some of those seats were just taken. Please choose other seats.' };
    }
    return { ok: false, error: error.message || 'Could not hold your seats. Please try again.' };
  }
  return { ok: true, heldUntil: String(data) };
}

export interface BookedSeat {
  registration_id: string;
  registration_number: string;
  seat_key: string;
  seat_label: string;
}

/** Books the held seats for one buyer: one registration per seat. Throws the database's reason. */
export async function bookSeats(eventId: string, personData: Record<string, unknown>, seatKeys: string[], holdToken: string): Promise<BookedSeat[]> {
  const db = createAdminClient();
  const { data, error } = await db.rpc('book_event_seats', {
    p_event_id: eventId,
    p_person_data: personData,
    p_seat_keys: seatKeys,
    p_hold_token: holdToken,
  });
  if (error) throw new Error(error.message || 'Booking failed');
  const registrations = (data as { registrations?: BookedSeat[] } | null)?.registrations ?? [];
  if (!registrations.length) throw new Error('Booking failed');
  return registrations;
}

/** The seats a paid order already booked (when the browser and the webhook both finish it). */
export async function seatsForOrder(eventId: string, orderId: string, email: string): Promise<BookedSeat[] | null> {
  const db = createAdminClient();
  const { data: payment } = await db.from('ticket_payments').select('status, email').eq('razorpay_order_id', orderId).maybeSingle();
  if (!payment || payment.status !== 'used') return null;
  if (payment.email.toLowerCase() !== email.trim().toLowerCase()) return null;
  const { data: regs } = await db
    .from('registrations')
    .select('id, registration_number, metadata')
    .eq('event_id', eventId)
    .eq('metadata->>payment_order_id', orderId);
  const seats = (regs ?? [])
    .map((r) => {
      const m = (r.metadata ?? {}) as { seat_key?: string; seat_label?: string };
      return { registration_id: r.id as string, registration_number: r.registration_number as string, seat_key: m.seat_key ?? '', seat_label: m.seat_label ?? '' };
    })
    .filter((s) => s.seat_key);
  return seats.length ? seats : null;
}
