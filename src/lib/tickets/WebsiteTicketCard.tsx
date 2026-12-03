/*
 * The ticket, drawn on the server (next/og / satori) as ONE image used everywhere: the
 * confirmation page and its downloads, the ticket email and the WhatsApp ticket. It is the
 * website design (components/ticket/TicketTemplate.tsx): event colour bar, ticket-type panel with
 * the tier and seat, date block, tear line, QR code, ticket ID, "Admit one" footer.
 *
 * Laid out in CSS pixels of the 340px card (inside a 12px frame), multiplied by S for a sharp image.
 * satori only does flexbox and inline styles.
 */

/**
 * 2x: sharp on phones and in email, with a 336px QR code that scans easily, while keeping the
 * render well inside Cloudflare Workers' memory and CPU limits (3x ran out of memory).
 */
export const S = 2;
const CARD = 340;
const FRAME = 12;
export const TICKET_IMAGE_WIDTH = (CARD + FRAME * 2) * S;

const INK = '#16151A';
const MUTED = '#6B6874';
const LINE = '#E7E4EC';
const PAPER = '#FFFFFF';

export interface WebsiteTicketData {
  type: string;
  eventName: string;
  /** "Tier 1 · Row T · Seat 42", or the ticket type name; null hides the panel */
  ticketName: string | null;
  monthShort: string;
  dayNum: string;
  dateLine: string;
  timeLine: string;
  venue: string;
  /** Walkathon distance, or null */
  distance: string | null;
  registrationNumber: string;
  email: string | null;
  qrDataUrl: string;
  /** The event website's primary colour */
  brand: string;
  /** Colour around the ticket (the website background), seen in the tear-line notches */
  notch: string;
}

const px = (n: number) => n * S;

/** Mixes a hex colour with white (amount 0–1 of white), for the pale ticket-type panel. */
function tint(hex: string, amount: number) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

const lines = (text: string, perLine: number) => Math.max(1, Math.ceil(text.length / perLine));

/**
 * The image height for this ticket. satori needs it up front; a little spare room goes into the
 * space above the footer, so text never gets cut off.
 */
export function websiteTicketHeight(d: WebsiteTicketData) {
  const name = 8 + 28 * lines(d.eventName, 21);
  const tier = d.ticketName ? 14 + 10 * 2 + 14 + 2 + 20 * lines(d.ticketName, 28) : 0;
  const details = Math.max(60, 20 + 3 + 18 + 3 + 18 * lines(d.venue, 29));
  const card =
    6 + 16 + 16 + name + tier + 18 * 2 + details + (d.distance ? 38 + 16 : 0) + 20 + 18 + 190 + 10 + 18 + 6 + 14 + (d.email ? 16 * lines(d.email, 44) : 0) + 18 + 11 * 2 + 16 + 2;
  return px(card + FRAME * 2 + 10);
}

export function WebsiteTicketCard({ d }: { d: WebsiteTicketData }) {
  const text = (size: number, lineHeight: number, extra: Record<string, unknown> = {}) => ({
    display: 'flex',
    fontSize: px(size),
    lineHeight: `${px(lineHeight)}px`,
    ...extra,
  });
  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', padding: px(FRAME), background: d.notch, fontFamily: 'Inter' }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: px(CARD),
          height: '100%',
          background: PAPER,
          color: INK,
          borderRadius: px(18),
          overflow: 'hidden',
          border: `${px(1)}px solid ${LINE}`,
        }}
      >
        <div style={{ display: 'flex', height: px(6), background: d.brand }} />

        {/* Event type */}
        <div style={{ ...text(11, 16, { padding: `${px(16)}px ${px(22)}px 0`, fontWeight: 700, letterSpacing: px(1.1), color: MUTED }) }}>
          {d.type.toUpperCase()}
        </div>

        {/* Event name */}
        <div style={{ ...text(22, 28, { padding: `${px(8)}px ${px(22)}px 0`, fontWeight: 700, color: INK }) }}>{d.eventName}</div>

        {/* Ticket type / seat */}
        {d.ticketName ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              margin: `${px(14)}px ${px(22)}px 0`,
              padding: `${px(10)}px ${px(12)}px ${px(10)}px ${px(16)}px`,
              borderRadius: px(10),
              // A straight colour bar on the left, as on the website ticket
              backgroundImage: `linear-gradient(to right, ${d.brand} ${px(4)}px, ${tint(d.brand, 0.9)} ${px(4)}px)`,
            }}
          >
            <div style={{ ...text(10, 14, { fontWeight: 700, letterSpacing: px(1), color: MUTED }) }}>TICKET TYPE</div>
            <div style={{ ...text(15, 20, { marginTop: px(2), fontWeight: 700, color: d.brand }) }}>{d.ticketName}</div>
          </div>
        ) : null}

        {/* Date block and details */}
        <div style={{ display: 'flex', padding: `${px(18)}px ${px(22)}px` }}>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: px(62),
              minHeight: px(60),
              flexShrink: 0,
              borderRadius: px(12),
              background: d.brand,
              color: '#FFFFFF',
              padding: `${px(8)}px 0`,
            }}
          >
            <div style={{ ...text(11, 14, { fontWeight: 700, letterSpacing: px(1.1), opacity: 0.85 }) }}>{d.monthShort.toUpperCase()}</div>
            <div style={{ ...text(26, 30, { fontWeight: 700 }) }}>{d.dayNum}</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', marginLeft: px(14), flexGrow: 1, flexBasis: 0, minWidth: 0 }}>
            <div style={{ ...text(14, 20, { fontWeight: 700, color: INK }) }}>{d.dateLine}</div>
            <div style={{ ...text(13, 18, { marginTop: px(3), color: MUTED }) }}>{d.timeLine}</div>
            <div style={{ ...text(13, 18, { marginTop: px(3), color: MUTED }) }}>{d.venue}</div>
          </div>
        </div>

        {d.distance ? (
          <div style={{ ...text(13, 18, { margin: `0 ${px(22)}px ${px(16)}px`, padding: `${px(10)}px ${px(12)}px`, borderRadius: px(10), background: '#F6F5F9' }) }}>
            <span style={{ color: MUTED }}>Distance&nbsp;</span>
            <span style={{ color: INK, fontWeight: 700 }}>{d.distance}</span>
          </div>
        ) : null}

        {/* Tear line with notches */}
        <div style={{ display: 'flex', position: 'relative', height: px(20), alignItems: 'center' }}>
          <div style={{ display: 'flex', position: 'absolute', left: px(-11), top: 0, width: px(20), height: px(20), borderRadius: px(10), background: d.notch, border: `${px(1)}px solid ${LINE}` }} />
          <div style={{ display: 'flex', flexGrow: 1, margin: `0 ${px(18)}px`, borderTop: `${px(2)}px dashed ${LINE}` }} />
          <div style={{ display: 'flex', position: 'absolute', right: px(-11), top: 0, width: px(20), height: px(20), borderRadius: px(10), background: d.notch, border: `${px(1)}px solid ${LINE}` }} />
        </div>

        {/* QR and ticket ID */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: `${px(18)}px ${px(22)}px ${px(6)}px` }}>
          <div style={{ display: 'flex', padding: px(10), borderRadius: px(14), background: '#FFFFFF', border: `${px(1)}px solid ${LINE}` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={d.qrDataUrl} width={px(168)} height={px(168)} alt="" />
          </div>
          <div style={{ ...text(13, 18, { marginTop: px(10), fontWeight: 700, letterSpacing: px(0.5), color: INK }) }}>{d.registrationNumber}</div>
        </div>

        {/* Buyer's email (no name on tickets); spare height collects here */}
        <div style={{ display: 'flex', flexGrow: 1, justifyContent: 'center', padding: `${px(14)}px ${px(22)}px ${px(18)}px` }}>
          {d.email ? <div style={{ ...text(12, 16, { color: MUTED }) }}>{d.email}</div> : null}
        </div>

        {/* Footer */}
        <div style={{ ...text(12, 16, { justifyContent: 'center', background: d.brand, color: '#FFFFFF', padding: `${px(11)}px ${px(22)}px`, fontWeight: 600 }) }}>
          Admit one · Show this QR code at the entrance
        </div>
      </div>
    </div>
  );
}
