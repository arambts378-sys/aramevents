import { NextRequest, NextResponse } from 'next/server';
import { loadSeatMap, seatStatus } from '@/services/seating.server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Which seats are taken, for the seat picker. Public, and says nothing about who booked a seat.
 * `?hold=<token>` also returns the seats this buyer is holding.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  if (!UUID.test(eventId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!(await loadSeatMap(eventId))) return NextResponse.json({ error: 'This event has no seat map.' }, { status: 404 });
  const status = await seatStatus(eventId, req.nextUrl.searchParams.get('hold'));
  return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
}
