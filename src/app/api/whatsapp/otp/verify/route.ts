import { NextRequest, NextResponse } from 'next/server';
import { phoneOtpEnabled, verifyPhoneOtp } from '@/services/phoneOtp.server';

/** Checks the code a ticket buyer got on WhatsApp; returns the proof the booking needs. Public. */
export async function POST(req: NextRequest) {
  if (!phoneOtpEnabled()) return NextResponse.json({ error: 'Mobile verification is not set up.' }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { phone?: unknown; code?: unknown };
  const result = await verifyPhoneOtp(body.phone, body.code);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
