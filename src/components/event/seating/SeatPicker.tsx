"use client";

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseSeatKey, rowLabel, seatKey, type SeatMap, type SeatSection } from '@/lib/seating/seatMap';
import { formatPaiseToINR } from '@/services/ticketService';
import type { PublicTicketAvailability } from '@/types';

/*
 * Seat selection, BookMyShow style, in two steps:
 *  1. A small plan of the venue (stage, then each tier as a coloured bar with its price and seats
 *     left). Tapping a tier opens it.
 *  2. That tier's seats, each numbered, rows lettered from the stage back. Seats taken by others
 *     are greyed out and refreshed every few seconds; the buyer's picks turn green.
 */

/** Tier colours, front to back, matching the venue plan (gold, purple, blue, teal, green) */
const PALETTE = ['#C9A227', '#8E3B91', '#3B78C4', '#149E8F', '#2E9D4E', '#D9534F', '#6C5CE7', '#E67E22'];
/** Biggest seat (px); also the size on phones, where rows scroll sideways */
const MAX_SEAT = 28;
/** Smallest seat that still shows its number */
const MIN_SEAT = 11;
/** Zoom steps above "fit the whole row" */
const ZOOM_SEATS = [20, 28];
/** Below this width the map scrolls with big seats instead of shrinking them */
const PHONE_WIDTH = 768;

const gapFor = (seat: number) => Math.max(2, Math.round(seat / 7));
const ROW_LETTER = 22;

/** The biggest seat size at which every seat of a row fits in `width` px. */
function fitSeat(section: SeatSection, width: number) {
  for (let seat = MAX_SEAT; seat > MIN_SEAT; seat--) {
    const gap = gapFor(seat);
    const row = section.seatsPerRow * (seat + gap) + (section.aisleAfter ? seat : 0) + 2 * (ROW_LETTER + gap) + 4;
    if (row <= width) return seat;
  }
  return MIN_SEAT;
}
const REFRESH_MS = 15000;

export interface SeatPickerProps {
  eventId: string;
  seatMap: SeatMap;
  tickets: PublicTicketAvailability[];
  selected: string[];
  onChange: (keys: string[]) => void;
  holdToken: string;
  /** Bump to fetch taken seats now (e.g. after a hold failed) */
  refreshSignal?: number;
  /** Seats that were just found to be taken, so they are cleared from the selection */
  onTakenChange?: (taken: Set<string>) => void;
}

export function SeatPicker({ eventId, seatMap, tickets, selected, onChange, holdToken, refreshSignal = 0, onTakenChange }: SeatPickerProps) {
  const [taken, setTaken] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeCode, setActiveCode] = useState<string | null>(() =>
    selected.length ? parseSeatKey(seatMap, selected[0])?.section.code ?? null : null,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const seatsRef = useRef<HTMLDivElement>(null);
  // Desktop: seats shrink so the whole row fits the box; zoom makes them bigger again.
  const cardRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  const [zoom, setZoom] = useState(0);
  const [edges, setEdges] = useState({ left: false, right: false });
  // Mouse drag to pan the seats sideways (touch screens swipe natively).
  const drag = useRef<{ x: number; scroll: number; moved: boolean } | null>(null);

  const updateEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  const pan = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (el) el.scrollBy({ left: direction * el.clientWidth * 0.7, behavior: 'smooth' });
  };

  const ticketById = useMemo(() => new Map(tickets.map((t) => [t.id, t])), [tickets]);
  const colorOf = useCallback((section: SeatSection) => PALETTE[seatMap.sections.indexOf(section) % PALETTE.length], [seatMap]);
  const active = seatMap.sections.find((s) => s.code === activeCode) ?? null;
  const sizes = useMemo(() => {
    if (!active || !width || width < PHONE_WIDTH) return [MAX_SEAT];
    const fit = fitSeat(active, width);
    return [fit, ...ZOOM_SEATS.filter((s) => s > fit)];
  }, [active, width]);
  const zoomIndex = Math.min(zoom, sizes.length - 1);
  const seat = sizes[zoomIndex];

  // Taken seats: now, every few seconds, and whenever the parent asks.
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/seats/${eventId}?hold=${encodeURIComponent(holdToken)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { taken?: string[] };
        if (!stopped) {
          const next = new Set(data.taken ?? []);
          setTaken(next);
          setLoaded(true);
          onTakenChange?.(next);
        }
      } catch {
        // Keep the last known state; the next refresh tries again.
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [eventId, holdToken, refreshSignal, onTakenChange]);

  // Seats left in each tier
  const leftByCode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of seatMap.sections) counts.set(s.code, s.rows * s.seatsPerRow);
    for (const key of taken) {
      const code = key.split('-')[0];
      if (counts.has(code)) counts.set(code, (counts.get(code) ?? 0) - 1);
    }
    return counts;
  }, [seatMap, taken]);

  // Opening a tier: centre its rows on the aisle and bring them into view.
  useEffect(() => {
    if (!active) return;
    const el = scrollRef.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    updateEdges();
  }, [active, seat, updateEdges]);

  useEffect(() => {
    window.addEventListener('resize', updateEdges);
    return () => window.removeEventListener('resize', updateEdges);
  }, [updateEdges]);

  const openTier = (code: string) => {
    setActiveCode(code);
    setZoom(0);
    setNotice(null);
    requestAnimationFrame(() => seatsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const currentSection = selected.length ? parseSeatKey(seatMap, selected[0])?.section ?? null : null;

  const toggle = useCallback(
    (key: string) => {
      const parsed = parseSeatKey(seatMap, key);
      if (!parsed) return;
      setNotice(null);
      if (selectedSet.has(key)) {
        onChange(selected.filter((k) => k !== key));
        return;
      }
      if (currentSection && currentSection.code !== parsed.section.code) {
        // One tier per booking: picking a seat in another tier starts over there.
        setNotice(`Seats are booked one tier at a time, so your ${currentSection.name} picks were cleared.`);
        onChange([key]);
        return;
      }
      // No limit of our own: only the organizer's "max per order" on the ticket, if they set one.
      const max = ticketById.get(parsed.section.ticketTypeId)?.max_per_order ?? Infinity;
      if (selected.length >= max) {
        setNotice(`${parsed.section.name} allows up to ${max} seats in one booking.`);
        return;
      }
      onChange([...selected, key]);
    },
    [seatMap, selected, selectedSet, currentSection, onChange, ticketById],
  );
  // Rows get a callback that never changes, so a click re-renders only the rows whose seats changed.
  const toggleRef = useRef(toggle);
  useEffect(() => {
    toggleRef.current = toggle;
  }, [toggle]);
  const stableToggle = useCallback((key: string) => toggleRef.current(key), []);

  const widest = Math.max(...seatMap.sections.map((s) => s.seatsPerRow));

  return (
    <div ref={cardRef} className="overflow-hidden rounded-[var(--website-card-radius,16px)] border border-outline-variant/70 bg-surface">
      {/* Step 1: the venue plan. Each tier is a bar; tap one to see its seats. */}
      <div className="px-4 pb-5 pt-5 sm:px-6">
        <div className="mx-auto flex max-w-[560px] flex-col items-center gap-2">
          <div className="mb-1 flex w-[62%] items-center justify-center rounded-md bg-on-surface/80 py-2 text-[12px] font-bold uppercase tracking-[0.3em] text-surface">
            {seatMap.stageLabel || 'Stage'}
          </div>
          {seatMap.sections.map((section) => {
            const ticket = ticketById.get(section.ticketTypeId);
            const left = Math.max(0, leftByCode.get(section.code) ?? 0);
            const onSale = ticket?.status === 'on_sale' && left > 0;
            const isActive = section.code === activeCode;
            const status = !ticket || ticket.status === 'sold_out' || left === 0
              ? 'Sold out'
              : ticket.status === 'scheduled'
                ? 'Opens soon'
                : ticket.status === 'sales_ended'
                  ? 'Sales ended'
                  : `${left.toLocaleString('en-IN')} left`;
            return (
              <React.Fragment key={section.code}>
                <button
                  type="button"
                  onClick={() => openTier(section.code)}
                  aria-pressed={isActive}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-left text-white transition-transform hover:scale-[1.01] disabled:opacity-50"
                  style={{
                    background: color(section, colorOf),
                    width: `${Math.round(60 + 40 * (section.seatsPerRow / widest))}%`,
                    boxShadow: isActive ? `0 0 0 3px var(--color-surface, #fff), 0 0 0 5px ${colorOf(section)}` : undefined,
                    opacity: onSale ? 1 : 0.55,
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
          {!active && <p className="mt-2 text-center text-[13px] text-on-surface-variant">Tap a tier to see its seats.</p>}
        </div>
      </div>

      {/* Step 2: the chosen tier's seats, numbered */}
      {active && (
        <div ref={seatsRef} className="scroll-mt-20 border-t border-outline-variant/60">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
            <p className="flex items-center gap-2 text-[15px] font-bold text-on-surface">
              <span className="h-3 w-3 rounded-full" style={{ background: colorOf(active) }} aria-hidden="true" />
              {active.name}
              {ticketById.get(active.ticketTypeId) && (
                <span className="font-semibold text-on-surface-variant">· {formatPaiseToINR(ticketById.get(active.ticketTypeId)!.price_amount)} per seat</span>
              )}
            </p>
            <div className="flex items-center gap-2">
              <span className="hidden text-[12px] text-on-surface-variant sm:inline">
                {edges.left || edges.right ? 'Drag or use the arrows to see more seats' : `Rows A to ${rowLabel(active.rows)} · zoom in for bigger seats`}
              </span>
              <div className="flex items-center gap-1" role="group" aria-label="Seat size">
                <button
                  type="button"
                  onClick={() => setZoom(Math.max(0, zoomIndex - 1))}
                  disabled={zoomIndex === 0}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-outline-variant/70 text-on-surface disabled:opacity-40"
                  aria-label="Smaller seats"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">zoom_out</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(Math.min(sizes.length - 1, zoomIndex + 1))}
                  disabled={zoomIndex === sizes.length - 1}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-outline-variant/70 text-on-surface disabled:opacity-40"
                  aria-label="Bigger seats"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">zoom_in</span>
                </button>
              </div>
            </div>
          </div>
          <div className="relative">
          {edges.left && (
            <button
              type="button"
              onClick={() => pan(-1)}
              aria-label="Show seats on the left"
              className="absolute left-2 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-outline-variant/70 bg-surface/95 text-on-surface shadow-lg hover:bg-surface"
            >
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">chevron_left</span>
            </button>
          )}
          {edges.right && (
            <button
              type="button"
              onClick={() => pan(1)}
              aria-label="Show seats on the right"
              className="absolute right-2 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-outline-variant/70 bg-surface/95 text-on-surface shadow-lg hover:bg-surface"
            >
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">chevron_right</span>
            </button>
          )}
          <div
            ref={scrollRef}
            onScroll={updateEdges}
            onPointerDown={(e) => {
              if (e.pointerType !== 'mouse' || e.button !== 0) return;
              drag.current = { x: e.clientX, scroll: e.currentTarget.scrollLeft, moved: false };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              const dx = e.clientX - d.x;
              if (!d.moved && Math.abs(dx) < 6) return;
              d.moved = true;
              e.currentTarget.scrollLeft = d.scroll - dx;
            }}
            onPointerUp={() => {
              // Keep the flag until the click that follows a drag has been swallowed.
              setTimeout(() => (drag.current = null), 0);
            }}
            onPointerLeave={() => {
              drag.current = null;
            }}
            onClickCapture={(e) => {
              if (drag.current?.moved) {
                e.stopPropagation();
                e.preventDefault();
              }
            }}
            className="cursor-grab select-none overflow-x-auto pb-6 [scrollbar-width:none] active:cursor-grabbing [&::-webkit-scrollbar]:hidden"
          >
            <div className="mx-auto flex w-max flex-col items-center px-0.5">
              <div className="mb-4 flex w-full max-w-[480px] flex-col items-center">
                <div className="h-1.5 w-full rounded-full bg-gradient-to-r from-transparent via-on-surface/40 to-transparent" aria-hidden="true" />
                <span className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.3em] text-on-surface-variant">Stage this way</span>
              </div>
              <SeatBlock
                seat={seat}
                section={active}
                color={colorOf(active)}
                disabled={ticketById.get(active.ticketTypeId)?.status !== 'on_sale'}
                taken={taken}
                selected={selectedSet}
                onToggle={stableToggle}
              />
            </div>
          </div>
          </div>
        </div>
      )}

      {/* Legend and messages */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-outline-variant/60 px-4 py-3 text-[12px] text-on-surface-variant sm:px-6">
        <span className="flex items-center gap-1.5"><span className="h-4 w-4 rounded-[4px] border-2 border-on-surface/40" aria-hidden="true" />Available</span>
        <span className="flex items-center gap-1.5"><span className="h-4 w-4 rounded-[4px] bg-[#1EA83C]" aria-hidden="true" />Selected</span>
        <span className="flex items-center gap-1.5"><span className="h-4 w-4 rounded-[4px] bg-on-surface/15" aria-hidden="true" />Sold</span>
        {!loaded && <span className="ml-auto">Loading seats…</span>}
      </div>
      {notice && (
        <p role="status" className="border-t border-outline-variant/60 bg-primary/[0.06] px-4 py-2.5 text-[13px] font-medium text-on-surface sm:px-6">
          {notice}
        </p>
      )}
    </div>
  );
}

function color(section: SeatSection, colorOf: (s: SeatSection) => string) {
  const c = colorOf(section);
  return `linear-gradient(90deg, ${c}, color-mix(in srgb, ${c} 80%, black))`;
}

function SeatBlock({
  seat,
  section,
  color,
  disabled,
  taken,
  selected,
  onToggle,
}: {
  seat: number;
  section: SeatSection;
  color: string;
  disabled: boolean;
  taken: Set<string>;
  selected: Set<string>;
  onToggle: (key: string) => void;
}) {
  const rows = Array.from({ length: section.rows }, (_, i) => i + 1);
  return (
    <div className="flex flex-col" style={{ gap: gapFor(seat) }} role="group" aria-label={`${section.name} seats`}>
      {rows.map((row) => {
        const rowKeys = Array.from({ length: section.seatsPerRow }, (_, i) => seatKey(section, row, i + 1));
        return (
          <Row
            key={row}
            seat={seat}
            section={section}
            row={row}
            color={color}
            disabled={disabled}
            takenMask={rowKeys.map((k) => (taken.has(k) ? '1' : '0')).join('')}
            selectedMask={rowKeys.map((k) => (selected.has(k) ? '1' : '0')).join('')}
            onToggle={onToggle}
          />
        );
      })}
    </div>
  );
}

/** One row of numbered seats. Memoised on its own seats' state, so a tap re-renders only its row. */
const Row = memo(function Row({
  seat,
  section,
  row,
  color,
  disabled,
  takenMask,
  selectedMask,
  onToggle,
}: {
  seat: number;
  section: SeatSection;
  row: number;
  color: string;
  disabled: boolean;
  takenMask: string;
  selectedMask: string;
  onToggle: (key: string) => void;
}) {
  const label = rowLabel(row);
  // Row letters stay pinned to both edges while the seats scroll under them.
  const rowLetter = 'sticky z-10 flex w-[22px] shrink-0 items-center justify-center self-stretch bg-surface text-[12px] font-bold text-on-surface-variant';
  return (
    <div className="flex items-center" style={{ gap: gapFor(seat) }}>
      <span className={`${rowLetter} left-0`}>{label}</span>
      {Array.from({ length: section.seatsPerRow }, (_, i) => {
        const number = i + 1;
        const key = seatKey(section, row, number);
        const isTaken = takenMask[i] === '1';
        const isSelected = selectedMask[i] === '1';
        const aisle = section.aisleAfter && number === section.aisleAfter ? seat : 0;
        return (
          <button
            key={number}
            type="button"
            disabled={disabled || (isTaken && !isSelected)}
            onClick={() => onToggle(key)}
            aria-pressed={isSelected}
            aria-label={`${section.name}, row ${label}, seat ${number}${isTaken ? ', sold' : ''}`}
            className="flex shrink-0 items-center justify-center rounded-t-[6px] rounded-b-[3px] font-semibold tabular-nums transition-colors disabled:cursor-not-allowed"
            style={{
              width: seat,
              height: seat,
              fontSize: seat >= 28 ? 11 : seat >= 22 ? 10 : seat >= 16 ? 8.5 : seat >= 13 ? 7 : 6.5,
              letterSpacing: seat < 16 ? '-0.03em' : undefined,
              marginRight: aisle,
              ...(isSelected
                ? { background: '#1EA83C', color: '#fff', border: '1px solid #1EA83C' }
                : isTaken || disabled
                  ? { background: 'color-mix(in srgb, currentColor 12%, transparent)', border: '1px solid transparent', opacity: 0.55 }
                  : { background: 'transparent', border: `1.5px solid ${color}`, color }),
            }}
          >
            {number}
          </button>
        );
      })}
      <span className={`${rowLetter} right-0`}>{label}</span>
    </div>
  );
});
