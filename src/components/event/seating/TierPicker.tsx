"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { type SeatMap, type SeatSection } from '@/lib/seating/seatMap';
import { formatPaiseToINR } from '@/services/ticketService';
import type { PublicTicketAvailability } from '@/types';

/*
 * Booking by tier, in two short steps: tap a tier on the venue plan (stage, then each tier as a
 * coloured bar), then say how many tickets. No seat map: the server picks and holds the seats
 * behind the scenes (seating.server.ts autoHoldSeats), so each ticket still gets its own ID and QR.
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
  const widest = Math.max(...seatMap.sections.map((s) => s.seatsPerRow));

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

  const leftIn = (section: SeatSection) => Math.max(0, section.rows * section.seatsPerRow - (takenByCode[section.code] ?? 0));
  const active = seatMap.sections.find((s) => s.ticketTypeId === ticketId) ?? null;
  const activeIndex = active ? seatMap.sections.indexOf(active) : -1;
  const activeTicket = active ? ticketById.get(active.ticketTypeId) : undefined;
  const activeLeft = active ? leftIn(active) : 0;
  const limit = Math.max(1, Math.min(activeLeft, activeTicket?.max_per_order ?? activeLeft));
  const setQuantity = (n: number) => active && onChange(active.ticketTypeId, Math.min(Math.max(1, n || 1), limit));

  return (
    <div className="mx-auto w-full max-w-[640px] overflow-hidden rounded-[var(--website-card-radius,16px)] border border-outline-variant/70 bg-surface">
      {/* Step 1: the venue plan. Each tier is a bar; tap one to choose it. */}
      <div className="px-4 pb-5 pt-5 sm:px-6">
        <div className="mx-auto flex max-w-[520px] flex-col items-center gap-2">
          <div className="mb-1 flex w-[62%] items-center justify-center rounded-md bg-on-surface/80 py-2 text-[12px] font-bold uppercase tracking-[0.3em] text-surface">
            {seatMap.stageLabel || 'Stage'}
          </div>
          {seatMap.sections.map((section, i) => {
            const ticket = ticketById.get(section.ticketTypeId);
            const color = PALETTE[i % PALETTE.length];
            const left = leftIn(section);
            const onSale = ticket?.status === 'on_sale' && left > 0;
            const isActive = section.ticketTypeId === ticketId;
            const status = !ticket || ticket.status === 'sold_out' || left === 0
              ? 'Sold out'
              : ticket.status === 'scheduled'
                ? 'Opens soon'
                : ticket.status === 'sales_ended'
                  ? 'Sales ended'
                  : loaded
                    ? `${left.toLocaleString('en-IN')} left`
                    : '';
            return (
              <React.Fragment key={section.code}>
                <button
                  type="button"
                  disabled={!onSale}
                  aria-pressed={isActive}
                  onClick={() => onChange(section.ticketTypeId, isActive ? quantity : 1)}
                  className="flex items-center justify-between gap-3 rounded-lg px-4 py-3 text-left text-white transition-transform enabled:hover:scale-[1.01] disabled:cursor-not-allowed"
                  style={{
                    background: `linear-gradient(90deg, ${color}, color-mix(in srgb, ${color} 80%, black))`,
                    width: `${Math.round(60 + 40 * (section.seatsPerRow / widest))}%`,
                    boxShadow: isActive ? `0 0 0 3px var(--color-surface, #fff), 0 0 0 5px ${color}` : undefined,
                    opacity: onSale ? 1 : 0.5,
                  }}
                >
                  <span className="min-w-0">
                    <span className="block text-[15px] font-bold leading-tight">{section.name}</span>
                    <span className="block text-[12px] text-white/85">{status}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[15px] font-bold">
                    {ticket ? formatPaiseToINR(ticket.price_amount) : ''}
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">{isActive ? 'expand_more' : 'chevron_right'}</span>
                  </span>
                </button>
                {seatMap.fohAfter === section.code && (
                  <div className="w-[40%] rounded-md border border-dashed border-outline-variant py-1.5 text-center text-[10px] font-bold uppercase tracking-[0.2em] text-on-surface-variant">
                    FOH · Sound &amp; light
                  </div>
                )}
              </React.Fragment>
            );
          })}
          {!active && <p className="mt-2 text-center text-[13px] text-on-surface-variant">Tap a tier to choose it.</p>}
        </div>
      </div>

      {/* Step 2: how many tickets, once a tier is chosen */}
      {active && (
        <div className="border-t border-outline-variant/60 px-4 py-5 sm:px-6">
          <div className="mx-auto max-w-[520px]">
            <p className="flex items-center gap-2 text-[15px] font-bold text-on-surface">
              <span className="h-3 w-3 rounded-full" style={{ background: PALETTE[activeIndex % PALETTE.length] }} aria-hidden="true" />
              {active.name}
              {activeTicket && <span className="font-semibold text-on-surface-variant">· {formatPaiseToINR(activeTicket.price_amount)} per ticket</span>}
            </p>
            <p className="mt-3 text-[13px] font-semibold text-on-surface">How many tickets?</p>
            <div className="mt-2 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuantity(quantity - 1)}
                  disabled={quantity <= 1}
                  aria-label="One fewer ticket"
                  className="flex h-11 w-11 items-center justify-center rounded-lg border border-outline-variant/70 text-on-surface disabled:opacity-40"
                >
                  <span className="material-symbols-outlined text-[22px]" aria-hidden="true">remove</span>
                </button>
                <input
                  inputMode="numeric"
                  aria-label="Number of tickets"
                  value={quantity}
                  onChange={(e) => setQuantity(parseInt(e.target.value.replace(/\D/g, ''), 10))}
                  className="h-11 w-16 rounded-lg border border-outline-variant/70 bg-transparent text-center text-[17px] font-bold text-on-surface"
                />
                <button
                  type="button"
                  onClick={() => setQuantity(quantity + 1)}
                  disabled={quantity >= limit}
                  aria-label="One more ticket"
                  className="flex h-11 w-11 items-center justify-center rounded-lg border border-outline-variant/70 text-on-surface disabled:opacity-40"
                >
                  <span className="material-symbols-outlined text-[22px]" aria-hidden="true">add</span>
                </button>
              </div>
              {activeTicket && (
                <div className="text-right">
                  <p className="text-[12px] text-on-surface-variant">Total</p>
                  <p className="text-[20px] font-bold text-on-surface">{formatPaiseToINR(activeTicket.price_amount * quantity)}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
