/*
 * The ticket card sent as the image of the WhatsApp ticket, drawn by next/og (satori), so only
 * flexbox and inline styles. Portrait 4:5, which WhatsApp shows large in the chat.
 *
 * Premium look: deep ink background, a gold accent, a serif event title, a perforated tear line
 * and a large white QR panel that scans easily straight off a phone screen.
 */

export const TICKET_CARD_SIZE = { width: 1080, height: 1350 };

const INK = '#121016';
const INK_SOFT = '#1D1A23';
const GOLD = '#D9B45A';
const GOLD_SOFT = '#8C7646';
const TEXT = '#F6F3EC';
const MUTED = '#A49FAD';

export interface TicketCardData {
  eventName: string;
  date: string;
  time: string;
  venue: string;
  ticketName: string | null;
  /** Reserved seating: "Row C · Seat 12" */
  seat?: string | null;
  /** Walkathon / race category, e.g. "5K Run" */
  category: string | null;
  /** Amount paid, formatted (₹499). Null for free and pay-at-venue tickets. */
  pricePaid: string | null;
  registrationNumber: string;
  /** Event poster as a PNG/JPEG data URL, shown across the top */
  posterDataUrl: string | null;
  /** PNG data URL of the ticket's QR code */
  qrDataUrl: string;
}

function titleSize(name: string, compact: boolean) {
  const size = name.length <= 18 ? 84 : name.length <= 34 ? 68 : name.length <= 60 ? 54 : 44;
  return compact ? Math.round(size * 0.8) : size;
}

/** Label over value. `inRow` shares a row's width equally with its siblings. */
function Detail({ label, value, inRow = false }: { label: string; value: string; inRow?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, ...(inRow ? { flexGrow: 1, flexBasis: 0 } : {}) }}>
      <div style={{ display: 'flex', fontSize: 22, letterSpacing: 4, color: GOLD_SOFT, fontFamily: 'Inter', fontWeight: 600 }}>
        {label}
      </div>
      <div style={{ display: 'flex', marginTop: 10, fontSize: 32, lineHeight: 1.25, color: TEXT, fontFamily: 'Inter', fontWeight: 600 }}>
        {value}
      </div>
    </div>
  );
}

export function TicketCard({ data }: { data: TicketCardData }) {
  // With a poster everything below it is tightened so the card keeps its 4:5 shape.
  const compact = Boolean(data.posterDataUrl);
  const venueMax = compact ? 80 : 110;
  const venue = data.venue.length > venueMax ? `${data.venue.slice(0, venueMax - 3).trimEnd()}…` : data.venue;
  const qrSize = compact ? 330 : 400;
  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', background: '#0A090C', padding: 40, fontFamily: 'Inter' }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          borderRadius: 40,
          background: `linear-gradient(160deg, ${INK_SOFT} 0%, ${INK} 60%)`,
          border: `2px solid ${GOLD_SOFT}`,
          overflow: 'hidden',
        }}
      >
        {/* Event poster as a banner, with a gold rule under it */}
        {data.posterDataUrl ? (
          <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={data.posterDataUrl} width={996} height={250} style={{ objectFit: 'cover', width: '100%', height: 250 }} alt="" />
            <div style={{ display: 'flex', height: 4, background: GOLD }} />
          </div>
        ) : null}

        {/* Top: brand row, title, details */}
        <div style={{ display: 'flex', flexDirection: 'column', padding: compact ? '32px 64px 20px' : '56px 64px 40px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 24, letterSpacing: 8, color: GOLD, fontWeight: 600 }}>ARAM EVENTS</div>
            <div
              style={{
                display: 'flex',
                fontSize: 20,
                letterSpacing: 6,
                color: INK,
                background: GOLD,
                padding: '10px 22px',
                borderRadius: 999,
                fontWeight: 700,
              }}
            >
              ADMIT ONE
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              marginTop: compact ? 22 : 44,
              fontFamily: 'Playfair',
              fontWeight: 700,
              fontSize: titleSize(data.eventName, compact),
              lineHeight: 1.1,
              color: TEXT,
            }}
          >
            {data.eventName}
          </div>
          <div style={{ display: 'flex', marginTop: compact ? 16 : 28, width: 120, height: 4, background: GOLD, borderRadius: 2 }} />

          <div style={{ display: 'flex', marginTop: compact ? 22 : 40, gap: 40 }}>
            <Detail label="DATE" value={data.date} inRow />
            <Detail label="TIME" value={data.time} inRow />
          </div>
          <div style={{ display: 'flex', marginTop: compact ? 18 : 32 }}>
            <Detail label="VENUE" value={venue} />
          </div>
        </div>

        {/* Perforated tear line with cut-out notches */}
        <div style={{ display: 'flex', alignItems: 'center', position: 'relative', height: 48 }}>
          <div style={{ display: 'flex', position: 'absolute', left: -26, width: 52, height: 52, borderRadius: 26, background: '#0A090C' }} />
          <div style={{ display: 'flex', flexGrow: 1, margin: '0 48px', borderTop: `3px dashed ${GOLD_SOFT}` }} />
          <div style={{ display: 'flex', position: 'absolute', right: -26, width: 52, height: 52, borderRadius: 26, background: '#0A090C' }} />
        </div>

        {/* Stub: attendee, ticket type, QR */}
        <div style={{ display: 'flex', flexGrow: 1, alignItems: 'center', padding: compact ? '16px 64px 20px' : '32px 64px 56px', gap: 44 }}>
          <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, flexBasis: 0, minWidth: 0 }}>
            {/* No attendee name on the ticket: the ticket ID and QR code identify it. */}
            <Detail label="TICKET ID" value={data.registrationNumber} />
            {data.ticketName ? (
              <div style={{ display: 'flex', marginTop: compact ? 18 : 26 }}>
                <Detail label="TICKET" value={data.ticketName} />
              </div>
            ) : null}
            {data.seat ? (
              <div style={{ display: 'flex', marginTop: compact ? 18 : 26 }}>
                <Detail label="SEAT" value={data.seat} />
              </div>
            ) : null}
            {data.category ? (
              <div style={{ display: 'flex', marginTop: compact ? 18 : 26 }}>
                <Detail label="CATEGORY" value={data.category} />
              </div>
            ) : null}
            {data.pricePaid ? (
              <div style={{ display: 'flex', marginTop: compact ? 18 : 26 }}>
                <div
                  style={{
                    display: 'flex',
                    fontSize: 22,
                    letterSpacing: 3,
                    color: GOLD,
                    border: `2px solid ${GOLD_SOFT}`,
                    borderRadius: 999,
                    padding: '8px 20px',
                    fontWeight: 700,
                  }}
                >
                  {`PAID ${data.pricePaid}`}
                </div>
              </div>
            ) : null}
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              background: '#FFFFFF',
              borderRadius: 28,
              padding: 22,
              boxShadow: `0 0 0 6px ${GOLD}`,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={data.qrDataUrl} width={qrSize} height={qrSize} alt="" />
            <div style={{ display: 'flex', marginTop: 8, fontSize: 20, letterSpacing: 4, color: '#3A3640', fontWeight: 600 }}>
              SCAN AT ENTRY
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 30, fontSize: 18, letterSpacing: 3, color: MUTED }}>
          PERSONAL TICKET · DO NOT SHARE
        </div>
      </div>
    </div>
  );
}
