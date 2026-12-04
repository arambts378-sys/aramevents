/**
 * One email per booking: every ticket in a single message, each with its own QR code.
 * Run: npm run test:whatsapp
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import fs from 'node:fs';

const stubs: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/admin': { createAdminClient: () => ({}) },
  '@/lib/site': { SITE_URL: 'https://aram.events', SUPPORT_EMAIL: 'support@aram.events' },
  '@/services/ticketService': { formatPaiseToINR: (p: number) => `₹${(p / 100).toLocaleString('en-IN')}` },
  '@/services/organizerMailer': { sendTransactionalEmail: async () => undefined },
  '@/services/qrCredentials': { qrCredentialsService: { ticketToken: async () => null } },
  '@/lib/tickets/renderTicketImage.server': { storedTicketPng: async () => null },
  '@/lib/whatsapp/ticketImageLink': { ticketImageUrl: () => 'https://aram.events/api/whatsapp/ticket-image/ticket.png?s=x' },
};
const moduleWithLoad = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const realLoad = moduleWithLoad._load;
moduleWithLoad._load = function (request: string, ...rest: unknown[]) {
  if (request in stubs) return stubs[request];
  return realLoad.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const emails = require('../purchaseEmails.server') as typeof import('../purchaseEmails.server');

const tickets = Array.from({ length: 10 }, (_, i) => ({
  registrationNumber: `ARAM-REG-${String(i + 1).padStart(8, '0')}`,
  ticketName: 'Tier 4',
  seat: `Row C · Seat ${12 + i}`,
  qrCid: `ticket-qr-${i + 1}`,
  picture: 'ticket' as const,
}));

describe('booking email', () => {
  test('lists every ticket of the booking in one email', () => {
    const mail = emails.buildBookingTicketsEmail({
      to: 'buyer@example.com',
      firstName: 'Asha',
      eventName: "Bharadwaj's Autograph",
      when: 'Sat, 16 January 2027, 5:30 pm',
      venue: "Vel's Vidhyalaya CBSE School, Tenkasi",
      tickets,
      invoice: { number: 'INV-1', total: '₹34,990', url: 'https://aram.events/invoice/1' },
    });
    assert.equal(mail.subject, "Your 10 tickets for Bharadwaj's Autograph and invoice");
    for (let i = 1; i <= 10; i++) assert.ok(mail.html.includes(`cid:ticket-qr-${i}`), `QR ${i} in the email`);
    assert.ok(mail.html.includes('Row C · Seat 21'));
    // The full ticket image (same as the site and WhatsApp), not a separate QR card
    assert.equal((mail.html.match(/<img src="cid:ticket-qr-\d+" width="340"/g) ?? []).length, 10);
    assert.ok(mail.html.includes('Ticket 10 of 10'));
    assert.equal((mail.text.match(/^Ticket \d+:/gm) ?? []).length, 10);
    if (process.env.BOOKING_EMAIL_PREVIEW) fs.writeFileSync(process.env.BOOKING_EMAIL_PREVIEW, mail.html);
  });

  test('escapes names and seats', () => {
    const mail = emails.buildBookingTicketsEmail({
      to: 'x@example.com',
      firstName: '<b>Ram</b>',
      eventName: 'A & B',
      when: 'Soon',
      venue: null,
      tickets: [{ ...tickets[0], seat: '<script>' }, tickets[1]],
      invoice: null,
    });
    assert.ok(!mail.html.includes('<script>'));
    assert.ok(mail.html.includes('&lt;b&gt;Ram&lt;/b&gt;'));
  });

  test('a ticket picture linked from the site is shown by its address, not as an attachment', () => {
    const mail = emails.buildBookingTicketsEmail({
      to: 'buyer@example.com',
      firstName: 'Asha',
      eventName: 'Concert',
      when: 'Sat 12 Dec',
      venue: 'Hall',
      invoice: null,
      tickets: [{ registrationNumber: 'ARAM-REG-1', ticketName: 'Tier 1', seat: null, qrCid: 'ticket-qr-1', picture: 'ticket', src: 'https://aram.events/t.png?a=1&b=2' }],
    });
    assert.ok(mail.html.includes('src="https://aram.events/t.png?a=1&amp;b=2"'), 'linked picture');
    assert.doesNotMatch(mail.html, /cid:ticket-qr-1/);
  });
});
