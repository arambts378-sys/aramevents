import 'server-only';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { splitWhatsAppNumber, toWhatsAppNumber } from '@/services/whatsappTickets.server';

/*
 * Mobile number verification for ticket booking: a 6-digit code sent on WhatsApp through Interakt.
 * The buyer must enter it before they can book, so every ticket is tied to a number that works.
 *
 * Needs an Authentication template approved by Meta (Interakt > Templates > Category:
 * Authentication, with the "Copy code" button). Its name goes in WHATSAPP_OTP_TEMPLATE. Until that
 * is set, booking works as before without the check.
 *
 * Codes are stored only as HMAC hashes, expire after 10 minutes and allow 5 tries. Sending is
 * rate limited per number and per IP, because every message costs money.
 */

const INTERAKT_MESSAGE_URL = 'https://api.interakt.ai/v1/public/message/';
export const OTP_EXPIRY_MINUTES = 10;
export const OTP_RESEND_SECONDS = 45;
const OTP_MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_PHONE_PER_HOUR = 5;
const MAX_SENDS_PER_IP_PER_HOUR = 15;
/** How long a verified number stays verified for booking */
const VERIFIED_TTL_SECONDS = 60 * 60;

function otpConfig() {
  const apiKey = process.env.INTERAKT_API_KEY?.trim();
  const template = process.env.WHATSAPP_OTP_TEMPLATE?.trim();
  if (!apiKey || !template) return null;
  return {
    apiKey,
    template,
    language: process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE?.trim() || process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en',
    defaultCountryCode: (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '91').replace(/\D/g, ''),
  };
}

/** Whether buyers must verify their mobile number on WhatsApp before booking. */
export function phoneOtpEnabled() {
  return otpConfig() !== null;
}

function secret(): string {
  const value = process.env.OTP_PEPPER_SECRET || process.env.ENCRYPTION_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (value) return value;
  if (process.env.NODE_ENV === 'production') throw new Error('No OTP secret set (OTP_PEPPER_SECRET or ENCRYPTION_KEY).');
  return 'arambts-dev-phone-otp';
}

const hmac = (text: string) => crypto.createHmac('sha256', secret()).update(text).digest('hex');
const hashCode = (phone: string, code: string) => hmac(`phone-otp:${phone}:${code}`);
const hashIp = (ip: string) => crypto.createHash('sha256').update(ip.trim()).digest('hex');

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** The number in international digits, or null if it isn't a usable mobile number. */
export function normalizeOtpPhone(phone: unknown): string | null {
  const cfg = otpConfig();
  return toWhatsAppNumber(phone, cfg?.defaultCountryCode || '91');
}

export type SendOtpResult =
  | { ok: true; expiresInSeconds: number; resendInSeconds: number }
  | { ok: false; error: string; retryInSeconds?: number };

export async function sendPhoneOtp(rawPhone: unknown, clientIp: string): Promise<SendOtpResult> {
  const cfg = otpConfig();
  if (!cfg) return { ok: false, error: 'Mobile verification is not set up.' };
  const phone = normalizeOtpPhone(rawPhone);
  if (!phone) return { ok: false, error: 'Enter a valid mobile number.' };

  const db = createAdminClient();
  const ipHash = hashIp(clientIp || 'unknown');
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const [{ data: recent }, { count: ipCount }] = await Promise.all([
    db.from('phone_otp_challenges').select('created_at').eq('phone', phone).gte('created_at', hourAgo).order('created_at', { ascending: false }),
    db.from('phone_otp_challenges').select('id', { count: 'exact', head: true }).eq('request_ip_hash', ipHash).gte('created_at', hourAgo),
  ]);
  const last = recent?.[0]?.created_at ? new Date(recent[0].created_at).getTime() : 0;
  const wait = Math.ceil((last + OTP_RESEND_SECONDS * 1000 - Date.now()) / 1000);
  if (wait > 0) return { ok: false, error: `Please wait ${wait} seconds before asking for a new code.`, retryInSeconds: wait };
  if ((recent?.length ?? 0) >= MAX_SENDS_PER_PHONE_PER_HOUR || (ipCount ?? 0) >= MAX_SENDS_PER_IP_PER_HOUR) {
    return { ok: false, error: 'Too many codes requested. Please try again in an hour.' };
  }

  const code = crypto.randomInt(100000, 1000000).toString();
  const { data: challenge, error } = await db
    .from('phone_otp_challenges')
    .insert({
      phone,
      otp_hash: hashCode(phone, code),
      expires_at: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString(),
      max_attempts: OTP_MAX_ATTEMPTS,
      request_ip_hash: ipHash,
    })
    .select('id')
    .single();
  if (error || !challenge) {
    console.error('[phone-otp] could not save challenge', error?.message);
    return { ok: false, error: 'Could not send the code. Please try again.' };
  }

  try {
    const res = await fetch(INTERAKT_MESSAGE_URL, {
      method: 'POST',
      headers: { Authorization: `Basic ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...splitWhatsAppNumber(phone),
        callbackData: 'phone-otp',
        type: 'Template',
        template: {
          name: cfg.template,
          languageCode: cfg.language,
          bodyValues: [code],
          // Authentication templates have a "Copy code" button that carries the code too.
          buttonValues: { '0': [code] },
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { result?: boolean; message?: string };
    if (!res.ok || data.result === false) throw new Error(`Interakt ${res.status}: ${data.message ?? 'unknown error'}`);
  } catch (err) {
    console.error('[phone-otp] WhatsApp send failed', (err as Error)?.message);
    // Don't count a code that never arrived against the buyer's limits.
    await db.from('phone_otp_challenges').delete().eq('id', challenge.id);
    return { ok: false, error: "We couldn't send a WhatsApp message to this number. Check that it has WhatsApp and try again." };
  }

  return { ok: true, expiresInSeconds: OTP_EXPIRY_MINUTES * 60, resendInSeconds: OTP_RESEND_SECONDS };
}

export type VerifyOtpResult = { ok: true; verificationToken: string } | { ok: false; error: string };

export async function verifyPhoneOtp(rawPhone: unknown, rawCode: unknown): Promise<VerifyOtpResult> {
  const phone = normalizeOtpPhone(rawPhone);
  const code = typeof rawCode === 'string' ? rawCode.replace(/\D/g, '') : '';
  if (!phone) return { ok: false, error: 'Enter a valid mobile number.' };
  if (code.length !== 6) return { ok: false, error: 'Enter the 6-digit code.' };

  const db = createAdminClient();
  const { data: challenge } = await db
    .from('phone_otp_challenges')
    .select('id, otp_hash, expires_at, attempt_count, max_attempts')
    .eq('phone', phone)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!challenge || new Date(challenge.expires_at).getTime() < Date.now()) {
    return { ok: false, error: 'This code has expired. Ask for a new one.' };
  }
  if (challenge.attempt_count >= challenge.max_attempts) {
    return { ok: false, error: 'Too many wrong tries. Ask for a new code.' };
  }
  // Count the try before checking, so parallel guesses can't skip the limit.
  const { data: counted } = await db
    .from('phone_otp_challenges')
    .update({ attempt_count: challenge.attempt_count + 1 })
    .eq('id', challenge.id)
    .eq('attempt_count', challenge.attempt_count)
    .select('id')
    .maybeSingle();
  if (!counted) return { ok: false, error: 'Please try again.' };

  if (!safeEqual(hashCode(phone, code), challenge.otp_hash)) {
    const left = challenge.max_attempts - challenge.attempt_count - 1;
    return { ok: false, error: left > 0 ? `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Ask for a new code.' };
  }
  await db.from('phone_otp_challenges').update({ verified_at: new Date().toISOString() }).eq('id', challenge.id);
  return { ok: true, verificationToken: phoneVerificationToken(phone) };
}

/** Proof, valid for an hour, that the buyer verified this number. Sent back with the booking. */
export function phoneVerificationToken(phone: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + VERIFIED_TTL_SECONDS;
  return `${expires}.${hmac(`phone-verified:${phone}:${expires}`)}`;
}

/** True when `token` proves `rawPhone` was verified (the same number, not expired). */
export function isPhoneVerified(rawPhone: unknown, token: unknown, now = Date.now()) {
  const phone = normalizeOtpPhone(rawPhone);
  if (!phone || typeof token !== 'string') return false;
  const [expiresText, signature] = token.split('.');
  const expires = Number(expiresText);
  if (!Number.isInteger(expires) || !signature || expires < Math.floor(now / 1000)) return false;
  return safeEqual(hmac(`phone-verified:${phone}:${expires}`), signature);
}
