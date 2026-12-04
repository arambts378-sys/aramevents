/**
 * Mobile number verification on WhatsApp, with fetch and the database replaced by in-memory fakes:
 * proves the code flow, limits and proof tokens, not that Erixon delivers. Run: npm run test:whatsapp
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

type Row = Record<string, unknown>;
let table: Row[] = [];
let nextId = 1;

/** Just enough of the Supabase query builder for phoneOtp.server.ts, over `table`. */
function query() {
  const filters: ((r: Row) => boolean)[] = [];
  let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  let payload: Row = {};
  let head = false;
  let limit = Infinity;
  const run = () => {
    if (op === 'insert') {
      const row = { id: `c${nextId++}`, attempt_count: 0, verified_at: null, created_at: new Date().toISOString(), ...payload };
      table.push(row);
      return [{ ...row }];
    }
    const hits = table.filter((r) => filters.every((f) => f(r)));
    if (op === 'delete') table = table.filter((r) => !hits.includes(r));
    if (op === 'update') hits.forEach((r) => Object.assign(r, payload));
    // Copies, like rows from the real database
    return hits.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, limit).map((r) => ({ ...r }));
  };
  const q = {
    select: (_cols?: string, opts?: { head?: boolean }) => ((head = Boolean(opts?.head)), q),
    insert: (row: Row) => ((op = 'insert'), (payload = row), q),
    update: (row: Row) => ((op = 'update'), (payload = row), q),
    delete: () => ((op = 'delete'), q),
    eq: (col: string, value: unknown) => (filters.push((r) => r[col] === value), q),
    is: (col: string, value: unknown) => (filters.push((r) => (r[col] ?? null) === value), q),
    gte: (col: string, value: string) => (filters.push((r) => String(r[col]) >= value), q),
    order: () => q,
    limit: (n: number) => ((limit = n), q),
    single: async () => ({ data: run()[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => void) => {
      const rows = run();
      resolve(head ? { count: rows.length, data: null } : { data: rows, error: null });
    },
  };
  return q;
}

const stubs: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/admin': { createAdminClient: () => ({ from: () => query() }) },
  '@/services/purchaseEmails.server': { eventWhen: () => '' },
  '@/lib/tickets/prepareTicketImage.server': { prepareTicketImage: async () => true },
};
const moduleWithLoad = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const realLoad = moduleWithLoad._load;
moduleWithLoad._load = function (request: string, ...rest: unknown[]) {
  if (request in stubs) return stubs[request];
  if (request === '@/lib/whatsapp/ticketImageLink') request = require.resolve('../../lib/whatsapp/ticketImageLink');
  if (request === '@/lib/whatsapp/provider') request = require.resolve('../../lib/whatsapp/provider');
  if (request === '@/services/whatsappTickets.server') request = require.resolve('../whatsappTickets.server');
  return realLoad.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const otp = require('../phoneOtp.server') as typeof import('../phoneOtp.server');

const realFetch = globalThis.fetch;
const MANAGED = ['ERIXON_API_TOKEN', 'ERIXON_VENDOR_UID', 'WHATSAPP_OTP_TEMPLATE', 'WHATSAPP_DEFAULT_COUNTRY_CODE', 'OTP_PEPPER_SECRET'];
const saved: Record<string, string | undefined> = {};
let sent: { body: Record<string, unknown> }[] = [];
let accept = true;

/** The code in the last WhatsApp message */
const lastCode = () => String(sent.at(-1)!.body.field_1);
/** Pretend the last code was sent long enough ago to ask for another */
const age = (seconds: number) => table.forEach((r) => (r.created_at = new Date(Date.parse(String(r.created_at)) - seconds * 1000).toISOString()));

beforeEach(() => {
  for (const key of MANAGED) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.ERIXON_API_TOKEN = 'test-token';
  process.env.ERIXON_VENDOR_UID = 'vendor-1';
  process.env.WHATSAPP_OTP_TEMPLATE = 'ticket_otp';
  process.env.OTP_PEPPER_SECRET = 'test-pepper';
  table = [];
  sent = [];
  accept = true;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push({ body: JSON.parse(String(init.body)) });
    return accept
      ? new Response(JSON.stringify({ result: 'success', message: 'Message sent successfully' }), { status: 200 })
      : new Response(JSON.stringify({ result: 'failed', message: 'Template not found' }), { status: 200 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of MANAGED) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('phone OTP', () => {
  test('is off until an OTP template is configured', () => {
    delete process.env.WHATSAPP_OTP_TEMPLATE;
    assert.equal(otp.phoneOtpEnabled(), false);
  });

  test('sends a 6-digit code with the copy-code button and stores only its hash', async () => {
    const result = await otp.sendPhoneOtp('98765 43210', '1.2.3.4');
    assert.equal(result.ok, true);
    const body = sent[0].body as { phone_number: string; template_name: string; field_1: string; copy_code: string; button_0: string };
    assert.equal(body.phone_number, '919876543210');
    assert.equal(body.template_name, 'ticket_otp');
    assert.match(lastCode(), /^\d{6}$/);
    assert.equal(body.copy_code, lastCode());
    assert.equal(body.button_0, lastCode());
    assert.equal(table.length, 1);
    assert.notEqual(table[0].otp_hash, lastCode());
    assert.equal(table[0].phone, '919876543210');
  });

  test('the right code verifies and the proof matches only that number', async () => {
    await otp.sendPhoneOtp('9876543210', '1.2.3.4');
    const result = await otp.verifyPhoneOtp('+91 98765 43210', lastCode());
    assert.equal(result.ok, true);
    const token = (result as { verificationToken: string }).verificationToken;
    assert.equal(otp.isPhoneVerified('9876543210', token), true);
    assert.equal(otp.isPhoneVerified('9876543211', token), false);
    assert.equal(otp.isPhoneVerified('9876543210', token + 'x'), false);
    assert.equal(otp.isPhoneVerified('9876543210', undefined), false);
    // A used code cannot be used again
    assert.equal((await otp.verifyPhoneOtp('9876543210', lastCode())).ok, false);
  });

  test('the proof expires after an hour', () => {
    const token = otp.phoneVerificationToken('919876543210', Date.now() - 61 * 60 * 1000);
    assert.equal(otp.isPhoneVerified('9876543210', token), false);
  });

  test('a wrong code fails, and five wrong tries lock the code', async () => {
    await otp.sendPhoneOtp('9876543210', '1.2.3.4');
    const wrong = lastCode() === '111111' ? '222222' : '111111';
    const first = await otp.verifyPhoneOtp('9876543210', wrong);
    assert.deepEqual(first, { ok: false, error: 'Wrong code. 4 tries left.' });
    for (let i = 0; i < 4; i++) await otp.verifyPhoneOtp('9876543210', wrong);
    assert.equal((await otp.verifyPhoneOtp('9876543210', lastCode())).ok, false);
  });

  test('an expired code fails', async () => {
    await otp.sendPhoneOtp('9876543210', '1.2.3.4');
    table[0].expires_at = new Date(Date.now() - 1000).toISOString();
    assert.deepEqual(await otp.verifyPhoneOtp('9876543210', lastCode()), { ok: false, error: 'This code has expired. Ask for a new one.' });
  });

  test('a new code needs a 45 second wait, and at most 5 an hour per number', async () => {
    assert.equal((await otp.sendPhoneOtp('9876543210', '1.2.3.4')).ok, true);
    const tooSoon = await otp.sendPhoneOtp('9876543210', '1.2.3.4');
    assert.equal(tooSoon.ok, false);
    assert.ok((tooSoon as { retryInSeconds?: number }).retryInSeconds! > 0);
    for (let i = 0; i < 4; i++) {
      age(50);
      assert.equal((await otp.sendPhoneOtp('9876543210', '1.2.3.4')).ok, true);
    }
    age(50);
    assert.deepEqual(await otp.sendPhoneOtp('9876543210', '1.2.3.4'), { ok: false, error: 'Too many codes requested. Please try again in an hour.' });
    assert.equal(sent.length, 5);
  });

  test('a failed WhatsApp send is not stored or counted', async () => {
    accept = false;
    const result = await otp.sendPhoneOtp('9876543210', '1.2.3.4');
    assert.equal(result.ok, false);
    assert.equal(table.length, 0);
  });

  test('rejects numbers that are not phone numbers', async () => {
    assert.equal((await otp.sendPhoneOtp('12', '1.2.3.4')).ok, false);
    assert.equal(sent.length, 0);
  });
});
