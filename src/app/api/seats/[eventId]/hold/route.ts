import { NextRequest, NextResponse } from 'next/server';
import { autoHoldSeats, holdSeats } from '@/services/seating.server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Holds a buyer's tickets for a few minutes so nobody else can take them. Public. The buyer sends a
 * tier and a quantity and the server picks the seats; `seatKeys` (specific seats) still works.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const body = (await req.json().catch(() => ({}))) as { ticketTypeId?: string; quantity?: unknown; seatKeys?: unknown; holdToken?: unknown };
  if (!UUID.test(eventId) || !UUID.test(body.ticketTypeId ?? '')) return NextResponse.json({ ok: false, error: 'Choose your tickets first.' }, { status: 400 });
  const result =
    body.quantity !== undefined
      ? await autoHoldSeats({ eventId, ticketTypeId: body.ticketTypeId!, quantity: body.quantity, holdToken: body.holdToken })
      : await holdSeats({ eventId, ticketTypeId: body.ticketTypeId!, seatKeys: body.seatKeys, holdToken: body.holdToken });
  return NextResponse.json(result, { status: result.ok ? 200 : 'taken' in result && result.taken ? 409 : 400 });
}
