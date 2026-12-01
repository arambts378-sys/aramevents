import { NextRequest, NextResponse } from 'next/server';
import { holdSeats } from '@/services/seating.server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Holds the seats a buyer picked for a few minutes, so nobody else can take them. Public. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const body = (await req.json().catch(() => ({}))) as { ticketTypeId?: string; seatKeys?: unknown; holdToken?: unknown };
  if (!UUID.test(eventId) || !UUID.test(body.ticketTypeId ?? '')) return NextResponse.json({ ok: false, error: 'Choose your seats first.' }, { status: 400 });
  const result = await holdSeats({ eventId, ticketTypeId: body.ticketTypeId!, seatKeys: body.seatKeys, holdToken: body.holdToken });
  return NextResponse.json(result, { status: result.ok ? 200 : result.taken ? 409 : 400 });
}
