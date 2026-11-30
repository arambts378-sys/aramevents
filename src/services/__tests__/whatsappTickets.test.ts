/**
 * WhatsApp ticket delivery, with fetch and the database stubbed: proves the requests we send to
 * Interakt, not that Interakt accepts them. Run: npm run test:whatsapp
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

// Stub the server-only guard, the database and the email helpers before loading the module.
const rows: Record<string, Record<string, unknown>> = {
  registrations: { registration_number: 'ARAM-REG-ABC123', person_id: 'p1' },
  events: { name: 'Chennai  Walkathon', start_date: '2026-12-20', start_time: '06:30', end_time: null, location: 'Marina Beach\nChennai' },
  people: { first_name: 'Asha', phone: '98765 43210' },
};
const stubs: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/admin': {
    createAdminClient: () => ({
      from: (table: string) => {
        const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: rows[table] ?? null }) };
        return query;
      },
    }),
  },
  '@/services/purchaseEmails.server': { eventWhen: () => 'Sun, 20 December 2026, 6:30 am' },
};
const moduleWithLoad = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const realLoad = moduleWithLoad._load;
moduleWithLoad._load = function (request: string, ...rest: unknown[]) {
  if (request in stubs) return stubs[request];
  // The real link signer, under its path alias
  if (request === '@/lib/whatsapp/ticketImageLink') request = require.resolve('../../lib/whatsapp/ticketImageLink');
  return realLoad.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const wa = require('../whatsappTickets.server') as typeof import('../whatsappTickets.server');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const link = require('../../lib/whatsapp/ticketImageLink') as typeof import('../../lib/whatsapp/ticketImageLink');

const realFetch = globalThis.fetch;
const MANAGED = ['INTERAKT_API_KEY', 'WHATSAPP_TICKET_TEMPLATE', 'WHATSAPP_TEMPLATE_LANGUAGE', 'WHATSAPP_DEFAULT_COUNTRY_CODE', 'NEXT_PUBLIC_APP_URL', 'NEXT_PUBLIC_SITE_URL'];
const saved: Record<string, string | undefined> = {};
let calls: { url: string; init: RequestInit }[] = [];
let respond: (url: string) => Response;

beforeEach(() => {
  for (const key of MANAGED) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.INTERAKT_API_KEY = 'test-key';
  process.env.WHATSAPP_TICKET_TEMPLATE = 'event_ticket';
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com/';
  calls = [];
  respond = () => new Response(JSON.stringify({ result: true, message: 'Message created successfully', id: 'msg-1' }), { status: 201 });
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(url);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of MANAGED) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('toWhatsAppNumber', () => {
  test('adds the default country code to 10-digit numbers', () => {
    assert.equal(wa.toWhatsAppNumber('98765 43210'), '919876543210');
    assert.equal(wa.toWhatsAppNumber('098765-43210'), '919876543210');
  });
  test('keeps international numbers', () => {
    assert.equal(wa.toWhatsAppNumber('+91 98765 43210'), '919876543210');
    assert.equal(wa.toWhatsAppNumber('+1 (415) 555-0100'), '14155550100');
    assert.equal(wa.toWhatsAppNumber('0044 20 7946 0958'), '442079460958');
  });
  test('rejects missing or impossible numbers', () => {
    assert.equal(wa.toWhatsAppNumber(''), null);
    assert.equal(wa.toWhatsAppNumber(undefined), null);
    assert.equal(wa.toWhatsAppNumber('12345'), null);
  });
});

describe('sendTicketWhatsApp', () => {
  test('does nothing when WhatsApp is not set up', async () => {
    delete process.env.INTERAKT_API_KEY;
    assert.equal(wa.whatsappTicketsEnabled(), false);
    assert.equal(await wa.sendTicketWhatsApp({ eventId: 'e1', registrationId: 'r1', qrToken: 'tok' }), 'not_configured');
    assert.equal(calls.length, 0);
  });

  test('sends the template through Interakt with a signed QR image link as the header', async () => {
    const result = await wa.sendTicketWhatsApp({ eventId: 'e1', registrationId: 'r1', qrToken: 'ARAM:raw-ticket-token' });
    assert.equal(result, 'sent');
    assert.equal(calls.length, 1);

    const [message] = calls;
    assert.equal(message.url, 'https://api.interakt.ai/v1/public/message/');
    assert.equal((message.init.headers as Record<string, string>).Authorization, 'Basic test-key');
    const body = JSON.parse(String(message.init.body));
    assert.equal(body.countryCode, '+91');
    assert.equal(body.phoneNumber, '9876543210');
    assert.equal(body.type, 'Template');
    assert.equal(body.template.name, 'event_ticket');
    assert.equal(body.template.languageCode, 'en');

    assert.equal(body.template.headerValues.length, 1);
    const image = new URL(body.template.headerValues[0]);
    assert.equal(image.origin + image.pathname, 'https://app.example.com/api/whatsapp/ticket-image/ticket.png');
    assert.deepEqual(link.verifyTicketImageLink(image.searchParams), { eventId: 'e1', registrationId: 'r1', token: 'ARAM:raw-ticket-token' });

    assert.deepEqual(
      body.template.bodyValues,
      // New lines and repeated spaces are not allowed in template values
      ['Asha', 'Chennai Walkathon', 'Sun, 20 December 2026, 6:30 am', 'Marina Beach Chennai', 'ARAM-REG-ABC123'],
    );
  });

  test('reports a failure from Interakt without throwing', async () => {
    respond = () => new Response(JSON.stringify({ result: false, message: 'Template not found' }), { status: 400 });
    assert.equal(await wa.sendTicketWhatsApp({ eventId: 'e1', registrationId: 'r1', qrToken: 'tok' }), 'failed');
  });
});

describe('splitWhatsAppNumber', () => {
  test('splits off one, two and three digit country codes', () => {
    assert.deepEqual(wa.splitWhatsAppNumber('919876543210'), { countryCode: '+91', phoneNumber: '9876543210' });
    assert.deepEqual(wa.splitWhatsAppNumber('14155550100'), { countryCode: '+1', phoneNumber: '4155550100' });
    assert.deepEqual(wa.splitWhatsAppNumber('442079460958'), { countryCode: '+44', phoneNumber: '2079460958' });
    assert.deepEqual(wa.splitWhatsAppNumber('971501234567'), { countryCode: '+971', phoneNumber: '501234567' });
  });
});

describe('ticket image links', () => {
  test('reject altered and expired links', () => {
    const ref = { eventId: 'e1', registrationId: 'r1', token: 'ARAM:abc' };
    const url = new URL(link.ticketImageUrl('https://app.example.com', ref, 0)!);
    assert.deepEqual(link.verifyTicketImageLink(url.searchParams, 0), ref);
    for (const [key, value] of [['t', 'ARAM:other'], ['r', 'r2'], ['e', 'e2']]) {
      const tampered = new URLSearchParams(url.searchParams);
      tampered.set(key, value);
      assert.equal(link.verifyTicketImageLink(tampered, 0), null);
    }
    assert.equal(link.verifyTicketImageLink(url.searchParams, 8 * 24 * 60 * 60 * 1000), null);
  });
});

describe('isWhatsAppOptIn', () => {
  test('accepts the form value and the saved checkout value only', () => {
    assert.equal(wa.isWhatsAppOptIn(true), true);
    assert.equal(wa.isWhatsAppOptIn('yes'), true);
    assert.equal(wa.isWhatsAppOptIn(''), false);
    assert.equal(wa.isWhatsAppOptIn(undefined), false);
  });
});
