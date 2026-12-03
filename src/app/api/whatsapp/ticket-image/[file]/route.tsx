import { NextRequest, NextResponse } from 'next/server';
import { verifyTicketImageLink } from '@/lib/whatsapp/ticketImageLink';
import { loadTicketImageData, renderTicketImage } from '@/lib/tickets/renderTicketImage.server';

/**
 * A ticket as an image: the same picture the confirmation page shows and downloads, the ticket
 * email carries and WhatsApp sends (the provider downloads it from here when it sends the
 * message). Public, but only renders links we signed (see ticketImageLink.ts).
 */
export async function GET(req: NextRequest) {
  const ref = verifyTicketImageLink(req.nextUrl.searchParams);
  if (!ref) return new NextResponse('Not found', { status: 404 });
  const data = await loadTicketImageData(ref);
  if (!data) return new NextResponse('Not found', { status: 404 });
  return renderTicketImage(data, { 'Cache-Control': 'private, max-age=3600', 'X-Robots-Tag': 'noindex' });
}
