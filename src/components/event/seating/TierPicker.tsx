"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { type SeatMap } from '@/lib/seating/seatMap';
import { formatPaiseToINR } from '@/services/ticketService';
import type { PublicTicketAvailability } from '@/types';

/*
 * Booking by tier: the buyer picks a tier and how many tickets they want. No seat map: the server
 * picks and holds the seats behind the scenes (see seating.server.ts autoHoldSeats), so each
 * ticket still gets its own ID and QR code.
 */

/** Tier colours, front to back, matching the venue plan (gold, purple, blue, teal, green) */
const PALETTE = ['#C9A227', '#8E3B91', '#3B78C4', '#149E8F', '#2E9D4E', '#D9534F', '#6C5CE7', '#E67E22'];
const REFRESH_MS = 15000;

export interface TierPickerProps {
  eventId: string;
  seatMap: SeatMap;
  tickets: PublicTicketAvailability[];
  /** The tier chosen, and how many tickets (0 when none) */
  ticketId: string | null;
  quantity: number;
  onChange: (ticketId: string | null, quantity: number) => void;
  holdToken: string;
  /** Bump to refresh the availability now (e.g. after a hold failed) */
  refreshSignal?: number;
}

export function TierPicker({ eventId, seatMap, tickets, ticketId, quantity, onChange, holdToken, refreshSignal = 0 }: TierPickerProps) {
  const [takenByCode, setTakenByCode] = useState<Record<string, number>>({});
  const [loaded, setLoaded] = useState(false);
  const ticketById = useMemo(() => new Map(tickets.map((t) => [t.id, t])), [tickets]);

  // How many tickets are left in each tier: now, every few seconds, and when the parent asks.
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/seats/${eventId}?hold=${encodeURIComponent(holdToken)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { taken?: string[] };
        if (stopped) return;
        const counts: Record<string, number> = {};
        for (const key of data.taken ?? []) {
          const code = key.split('-')[0];
          counts[code] = (counts[code] ?? 0) + 1;
        }
        setTakenByCode(counts);
        setLoaded(true);
      } catch {
        // Keep the last numbers; the next refresh tries again.
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [eventId, holdToken, refreshSignal]);

  return (
    <div className="overflow-hidden rounded-[var(--website-card-radius,16px)] border border-outline-variant/70 bg-surface">
      <ul className="divide-y divide-outline-variant/60">
        {seatMap.sections.map((section, i) => {
          const ticket = ticketById.get(section.ticketTypeId);
          const color = PALETTE[i % PALETTE.length];
          const left = Math.max(0, section.rows * section.seatsPerRow - (takenByCode[section.code] ?? 0));
          const onSale = ticket?.status === 'on_sale' && left > 0;
          const limit = Math.min(left, ticket?.max_per_order ?? left);
          const selected = ticketId === section.ticketTypeId;
          const status = !ticket || ticket.status === 'sold_out' || left === 0
            ? 'Sold out'
            : ticket.status === 'scheduled'
              ? 'Sales open soon'
              : ticket.status === 'sales_ended'
                ? 'Sales ended'
                : loaded
                  ? `${left.toLocaleString('en-IN')} left`
                  : '';
          const setQuantity = (n: number) => onChange(section.ticketTypeId, Math.min(Math.max(1, n || 1), Math.max(1, limit)));
          return (
            <li key={section.code} className={selected ? 'bg-on-surface/[0.04]' : ''}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-6">
                <button
                  type="button"
                  disabled={!onSale}
                  aria-pressed={selected}
                  onClick={() => (selected ? onChange(null, 0) : onChange(section.ticketTypeId, 1))}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <span
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2"
                    style={{ borderColor: color }}
                    aria-hidden="true"
                  >
                    {selected && <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-[16px] font-bold text-on-surface">
                      <span className="h-3 w-3 rounded-full" style={{ background: color }} aria-hidden="true" />
                      {section.name}
                    </span>
                    {status && <span className="block text-[12px] text-on-surface-variant">{status}</span>}
                  </span>
                </button>
                <span className="text-[17px] font-bold text-on-surface">{ticket ? formatPaiseToINR(ticket.price_amount) : ''}</span>

                {selected && onSale && (
                  <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-outline-variant/70 bg-surface px-4 py-3 sm:w-auto sm:min-w-[260px]">
                    <span className="text-[13px] font-semibold text-on-surface">Tickets</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setQuantity(quantity - 1)}
                        disabled={quantity <= 1}
                        aria-label="One fewer ticket"
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-outline-variant/70 text-on-surface disabled:opacity-40"
                      >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">remove</span>
                      </button>
                      <input
                        inputMode="numeric"
                        aria-label="Number of tickets"
                        value={quantity}
                        onChange={(e) => setQuantity(parseInt(e.target.value.replace(/\D/g, ''), 10))}
                        className="h-9 w-14 rounded-lg border border-outline-variant/70 bg-transparent text-center text-[15px] font-bold text-on-surface"
                      />
                      <button
                        type="button"
                        onClick={() => setQuantity(quantity + 1)}
                        disabled={quantity >= limit}
                        aria-label="One more ticket"
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-outline-variant/70 text-on-surface disabled:opacity-40"
                      >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">add</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
