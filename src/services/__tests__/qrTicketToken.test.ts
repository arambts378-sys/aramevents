/**
 * QR tokens when several finishers of one paid order run at once (Razorpay sends more than one
 * payment notice, and the buyer's browser reports back too). Run: npm run test:whatsapp
 */
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

process.env.QR_SIGNING_SECRET = 'test-qr-secret';

type Row = Record<string, unknown>;
let credentials: Row[] = [];
let registration: Row = { status: 'confirmed', event_id: 'e1' };
/** Simulates another finisher creating the credential between our read and our insert */
let competitorInsertsFirst = false;

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let insert: Row | null = null;
  const rows = () => (table === 'registrations' ? [registration] : credentials).filter((r) => filters.every((f) => f(r)));
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v || table === 'registrations'), q),
    order: () => q,
    limit: () => q,
    insert: (row: Row) => ((insert = row), q),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    single: async () => {
      if (insert) {
        if (competitorInsertsFirst || credentials.some((c) => c.registration_id === insert!.registration_id && c.status === 'active')) {
          return { data: null, error: { message: 'duplicate key value violates unique constraint' } };
        }
        credentials.push(insert);
        return { data: insert, error: null };
      }
      const r = rows()[0];
      return r ? { data: r, error: null } : { data: null, error: { message: 'no rows' } };
    },
  };
  return q;
}

const admin = { from: (t: string) => query(t) };
const stubs: Record<string, unknown> = {
  '@/lib/supabase/admin': { createAdminClient: () => admin },
  '@/lib/supabase/server': { createClient: async () => admin },
};
const moduleWithLoad = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const realLoad = moduleWithLoad._load;
moduleWithLoad._load = function (request: string, ...rest: unknown[]) {
  if (request in stubs) return stubs[request];
  return realLoad.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { qrCredentialsService } = require('../qrCredentials') as typeof import('../qrCredentials');

beforeEach(() => {
  credentials = [];
  registration = { status: 'confirmed', event_id: 'e1' };
  competitorInsertsFirst = false;
});

describe('ticketToken', () => {
  test('creates the credential when there is none', async () => {
    const token = await qrCredentialsService.ticketToken('e1', 'r1');
    assert.match(token ?? '', /^ARAM:/);
    assert.equal(credentials.length, 1);
  });

  test('returns the existing credential instead of making another', async () => {
    const first = await qrCredentialsService.ticketToken('e1', 'r1');
    const second = await qrCredentialsService.ticketToken('e1', 'r1');
    assert.equal(second, first);
    assert.equal(credentials.length, 1);
  });

  test('lost the race: uses the credential another finisher just created', async () => {
    // Another finisher's credential appears while ours fails to insert.
    const theirs = await qrCredentialsService.ticketToken('e1', 'r1');
    const saved = credentials;
    credentials = [];
    competitorInsertsFirst = true;
    const originalRead = admin.from;
    let reads = 0;
    admin.from = (t: string) => {
      const q = originalRead(t);
      if (t === 'qr_credentials') {
        const maybeSingle = q.maybeSingle;
        q.maybeSingle = async () => {
          reads++;
          if (reads >= 2) credentials = saved; // committed by the other finisher by now
          return maybeSingle();
        };
      }
      return q;
    };
    try {
      const ours = await qrCredentialsService.ticketToken('e1', 'r1');
      assert.equal(ours, theirs, 'both finishers end up with the same QR token');
    } finally {
      admin.from = originalRead;
    }
  });
});
