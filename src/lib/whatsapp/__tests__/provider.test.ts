/** WhatsApp provider requests (fetch stubbed). Run: npm run test:whatsapp */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sendWhatsAppTemplate, whatsappProvider } from '../provider';

const KEYS = ['ERIXON_API_TOKEN', 'ERIXON_VENDOR_UID', 'ERIXON_API_BASE'];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let calls: { url: string; init: RequestInit }[] = [];
let reply: Response;

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  calls = [];
  reply = new Response(JSON.stringify({ result: 'success', message: 'Message sent successfully', data: { status: 'sent' } }), { status: 200 });
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply;
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('whatsapp provider', () => {
  test('is set up only with both the Erixon token and vendor id', () => {
    assert.equal(whatsappProvider(), null);
    process.env.ERIXON_API_TOKEN = 't';
    assert.equal(whatsappProvider(), null);
    process.env.ERIXON_VENDOR_UID = 'v';
    assert.equal(whatsappProvider(), 'erixon');
  });

  test('Erixon: ticket template with image header and four body fields', async () => {
    process.env.ERIXON_API_TOKEN = 'secret-token';
    process.env.ERIXON_VENDOR_UID = 'vendor-123';
    await sendWhatsAppTemplate({
      to: '919876543210',
      template: 'event_ticket',
      language: 'en_US',
      headerImage: 'https://aram.events/api/whatsapp/ticket-image/ticket.png?x=1',
      bodyValues: ['Bharadwaj in Autograph', 'Sat, 16 January 2027', 'Tenkasi', 'Tier 1 · Row T · Seat 42 (ARAM-REG-1)'],
      contact: { first_name: 'Asha', last_name: null, email: 'a@example.com' },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://meta.whatsappmessages.in/api/vendor-123/contact/send-template-message');
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer secret-token');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
      phone_number: '919876543210',
      template_name: 'event_ticket',
      template_language: 'en_US',
      field_1: 'Bharadwaj in Autograph',
      field_2: 'Sat, 16 January 2027',
      field_3: 'Tenkasi',
      field_4: 'Tier 1 · Row T · Seat 42 (ARAM-REG-1)',
      header_image: 'https://aram.events/api/whatsapp/ticket-image/ticket.png?x=1',
      contact: { first_name: 'Asha', email: 'a@example.com' },
    });
  });

  test('Erixon: OTP goes in the body and the copy-code button', async () => {
    process.env.ERIXON_API_TOKEN = 't';
    process.env.ERIXON_VENDOR_UID = 'v';
    process.env.ERIXON_API_BASE = 'https://example.test/api/';
    await sendWhatsAppTemplate({ to: '919876543210', template: 'ticket_otp', language: 'en_US', bodyValues: ['123456'], copyCode: '123456' });
    const body = JSON.parse(String(calls[0].init.body));
    assert.equal(calls[0].url, 'https://example.test/api/v/contact/send-template-message');
    assert.equal(body.field_1, '123456');
    assert.equal(body.copy_code, '123456');
    // Erixon refuses an authentication template without button_0
    assert.equal(body.button_0, '123456');
  });

  test('Erixon: a failed result throws with its message', async () => {
    process.env.ERIXON_API_TOKEN = 't';
    process.env.ERIXON_VENDOR_UID = 'v';
    reply = new Response(JSON.stringify({ result: 'failed', message: 'Phone number format wrong' }), { status: 422 });
    await assert.rejects(
      sendWhatsAppTemplate({ to: '91', template: 'x', language: 'en_US', bodyValues: [] }),
      /Erixon send failed \(422\): Phone number format wrong/,
    );
  });
});
