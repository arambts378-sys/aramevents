import { NextRequest, NextResponse } from 'next/server';
import { getTrustedClientIp } from '@/lib/security/clientIp';
import { phoneOtpEnabled, sendPhoneOtp } from '@/services/phoneOtp.server';

/** Sends a 6-digit code on WhatsApp to the number a ticket buyer entered. Public. */
export async function POST(req: NextRequest) {
  if (!phoneOtpEnabled()) return NextResponse.json({ error: 'Mobile verification is not set up.' }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { phone?: unknown };
  const result = await sendPhoneOtp(body.phone, getTrustedClientIp(req));
  if (!result.ok) return NextResponse.json(result, { status: result.retryInSeconds ? 429 : 400 });
  return NextResponse.json(result);
}
