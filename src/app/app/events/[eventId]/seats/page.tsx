"use client";

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useAppContext } from '@/context/AppContext';
import { createClient } from '@/lib/supabase/client';
import { registrationsService } from '@/services/registrations';
import { formatPaiseToINR } from '@/services/ticketService';
import { parseSeatKey, parseSeatMap, rowLabel, seatKey, type SeatMap, type SeatSection } from '@/lib/seating/seatMap';
import { downloadCsv } from '@/lib/csv';
import type { Registration } from '@/types';

/*
 * Booked Seats: every seat sold for the event, on the seat map and in a list, with the buyer.
 * Cancelling a ticket here cancels its registration (its QR code stops working) and puts the seat
 * back on sale straight away: the public seat map treats a cancelled ticket's seat as free.
 */

const PALETTE = ['#C9A227', '#8E3B91', '#3B78C4', '#149E8F', '#2E9D4E', '#D9534F', '#6C5CE7', '#E67E22'];

interface BookedSeat {
  key: string;
  section: SeatSection;
  row: number;
  seat: number;
  registration: Registration;
}

const meta = (r: Registration, field: string) => {
  const value = (r.metadata ?? {})[field];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
};
const personName = (r: Registration) => [r.person?.first_name, r.person?.last_name].filter(Boolean).join(' ') || '—';
const seatText = (b: Pick<BookedSeat, 'row' | 'seat'>) => `${rowLabel(b.row)}${b.seat}`;

export default function BookedSeatsPage() {
  const router = useRouter();
  const routeParams = useParams();
  const eventId = routeParams?.eventId as string;
  const { getEvent, isHydrated } = useAppContext();
  const event = getEvent(eventId);

  const [seatMap, setSeatMap] = useState<SeatMap | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tier, setTier] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [showCancelled, setShowCancelled] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Registration[] | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    // State is only set after the data arrives (the page starts in its loading state).
    try {
      const supabase = createClient();
      const [{ data: ev, error: evError }, regs] = await Promise.all([
        supabase.from('events').select('seat_map').eq('id', eventId).maybeSingle(),
        registrationsService.getEventRegistrations(eventId),
      ]);
      if (evError) throw evError;
      setSeatMap(parseSeatMap((ev as { seat_map?: unknown } | null)?.seat_map));
      setRegistrations(regs);
      setError(null);
    } catch (err) {
      console.error(err);
      setError('Unable to load booked seats. Please check your permissions.');
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    if (!isHydrated || !eventId) return;
    // Deferred, so no state changes during the effect itself.
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [isHydrated, eventId, load]);

  // Every registration that has a seat on this map
  const seats = useMemo<BookedSeat[]>(() => {
    if (!seatMap) return [];
    const out: BookedSeat[] = [];
    for (const registration of registrations) {
      const key = meta(registration, 'seat_key');
      const parsed = key ? parseSeatKey(seatMap, key) : null;
      if (parsed) out.push({ key, ...parsed, registration });
    }
    return out;
  }, [seatMap, registrations]);

  const active = useMemo(() => seats.filter((s) => s.registration.status === 'confirmed' || s.registration.status === 'pending'), [seats]);
  const activeByKey = useMemo(() => new Map(active.map((s) => [s.key, s])), [active]);

  const stats = useMemo(() => {
    if (!seatMap) return [];
    return seatMap.sections.map((section, i) => {
      const booked = active.filter((s) => s.section.code === section.code);
      const revenue = booked.reduce((sum, s) => sum + (Number(meta(s.registration, 'ticket_price_amount')) || 0), 0);
      return { section, color: PALETTE[i % PALETTE.length], booked: booked.length, total: section.rows * section.seatsPerRow, revenue };
    });
  }, [seatMap, active]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (showCancelled ? seats : active)
      .filter((s) => tier === 'all' || s.section.code === tier)
      .filter((s) => {
        if (!q) return true;
        const r = s.registration;
        return [personName(r), r.person?.email, r.person?.phone, r.registration_number, `${s.section.name} ${seatText(s)}`, seatText(s)]
          .some((v) => (v ?? '').toLowerCase().includes(q));
      })
      .sort((a, b) =>
        seatMap!.sections.indexOf(a.section) - seatMap!.sections.indexOf(b.section) || a.row - b.row || a.seat - b.seat,
      );
  }, [seats, active, showCancelled, tier, query, seatMap]);

  const selected = selectedKey ? activeByKey.get(selectedKey) ?? null : null;
  // Other seats bought in the same order, so the organizer can cancel them together
  const sameOrder = useMemo(() => {
    if (!selected) return [];
    const order = meta(selected.registration, 'payment_order_id');
    if (!order) return [selected];
    return active.filter((s) => meta(s.registration, 'payment_order_id') === order);
  }, [selected, active]);

  const cancel = async (regs: Registration[]) => {
    setCancelling(true);
    setError(null);
    try {
      for (const r of regs) await registrationsService.cancelRegistration(r.id);
      setNotice(
        regs.length === 1
          ? `Ticket ${regs[0].registration_number} cancelled. The seat is back on sale.`
          : `${regs.length} tickets cancelled. Their seats are back on sale.`,
      );
      setConfirming(null);
      setSelectedKey(null);
      await load();
    } catch (err) {
      console.error(err);
      setError('Could not cancel the ticket. Please check your permissions and try again.');
    } finally {
      setCancelling(false);
    }
  };

  const exportCsv = () => {
    const headers = ['Tier', 'Row', 'Seat', 'Ticket ID', 'Name', 'Email', 'Phone', 'Price', 'Order', 'Status', 'Booked at'];
    const rows = list.map((s) => [
      s.section.name,
      rowLabel(s.row),
      s.seat,
      s.registration.registration_number,
      personName(s.registration),
      s.registration.person?.email,
      s.registration.person?.phone,
      formatPaiseToINR(Number(meta(s.registration, 'ticket_price_amount')) || 0),
      meta(s.registration, 'payment_order_id'),
      s.registration.status,
      s.registration.registered_at ? new Date(s.registration.registered_at).toLocaleString() : '',
    ]);
    const name = (event?.name || 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'event';
    downloadCsv(`${name}-booked-seats-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  };

  if (!isHydrated || !event) {
    return <div className="p-10 text-center text-on-surface-variant">Loading workspace...</div>;
  }

  const shownSections = seatMap ? seatMap.sections.filter((s) => tier === 'all' || s.code === tier) : [];

  return (
    <div className="min-h-screen flex flex-col bg-surface-container-lowest">
      <header className="min-h-14 border-b border-outline-variant/60 flex items-center px-4 sm:px-6 gap-3 sm:gap-4 sticky top-0 bg-surface-container-lowest z-10">
        <button onClick={() => router.push(`/app/events/${eventId}`)} className="text-on-surface-variant hover:text-on-surface p-1" aria-label="Back to the event">
          <span className="material-symbols-outlined text-xl">arrow_back</span>
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-label-md font-bold text-on-surface leading-tight">BOOKED SEATS</h1>
          <div className="text-xs text-on-surface-variant truncate">Who booked which seat for {event.name}, and cancellations</div>
        </div>
        {active.length > 0 && (
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-ds-line text-ds-ink text-[13px] font-semibold hover:border-ds-accent hover:text-ds-accent font-jakarta"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">download</span>
            Export CSV
          </button>
        )}
      </header>

      <main className="flex-1 max-w-[1760px] mx-auto w-full p-4 sm:p-8 space-y-6">
        {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[14px] text-red-800">{error}</div>}
        {notice && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[14px] text-emerald-900">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-emerald-700" aria-label="Dismiss">
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        )}

        {loading ? (
          <div className="p-10 text-center text-on-surface-variant">Loading booked seats...</div>
        ) : !seatMap ? (
          <section className="bg-white border border-ds-line rounded-2xl p-8 text-center shadow-xs">
            <span className="material-symbols-outlined text-5xl text-ds-muted">event_seat</span>
            <h2 className="mt-3 text-[17px] font-bold text-ds-ink font-space">This event has no seat map</h2>
            <p className="mt-1 text-[13px] text-ds-muted font-jakarta">Booked seats appear here for events where buyers pick their seats.</p>
            <Link href={`/app/events/${eventId}/registration`} className="mt-4 inline-flex text-[13px] font-semibold text-ds-accent">
              See all registrations
            </Link>
          </section>
        ) : (
          <>
            {/* Tier summary: click to filter */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <TierTile
                label="All tiers"
                color="#6B7280"
                booked={active.length}
                total={stats.reduce((n, s) => n + s.total, 0)}
                revenue={stats.reduce((n, s) => n + s.revenue, 0)}
                active={tier === 'all'}
                onClick={() => setTier('all')}
              />
              {stats.map((s) => (
                <TierTile
                  key={s.section.code}
                  label={s.section.name}
                  color={s.color}
                  booked={s.booked}
                  total={s.total}
                  revenue={s.revenue}
                  active={tier === s.section.code}
                  onClick={() => setTier(s.section.code)}
                />
              ))}
            </section>

            <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
              {/* Seat map */}
              <section className="min-w-0 flex-1 bg-white border border-ds-line rounded-2xl shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-line px-5 py-3">
                  <h2 className="text-[15px] font-bold text-ds-ink font-space">Seat map</h2>
                  <div className="flex items-center gap-4 text-[12px] text-ds-muted font-jakarta">
                    <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-[3px] bg-slate-700" />Booked</span>
                    <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-[3px] border border-slate-300" />Free</span>
                    <span>Click a booked seat for details</span>
                  </div>
                </div>
                <div className="overflow-x-auto px-5 py-5">
                  <div className="mx-auto flex w-max flex-col items-center gap-6">
                    <div className="w-64 rounded-md bg-slate-800 py-1.5 text-center text-[11px] font-bold uppercase tracking-[0.3em] text-white">
                      {seatMap.stageLabel || 'Stage'}
                    </div>
                    {shownSections.map((section) => (
                      <OrganizerSection
                        key={section.code}
                        section={section}
                        color={PALETTE[seatMap.sections.indexOf(section) % PALETTE.length]}
                        booked={activeByKey}
                        selectedKey={selectedKey}
                        onSelect={setSelectedKey}
                      />
                    ))}
                  </div>
                </div>
              </section>

              {/* Selected seat */}
              <aside className="w-full xl:w-[360px] xl:sticky xl:top-20 bg-white border border-ds-line rounded-2xl p-5 shadow-xs">
                {selected ? (
                  <div className="space-y-4 font-jakarta">
                    <div>
                      <p className="text-[12px] font-semibold uppercase tracking-wide text-ds-muted">Seat</p>
                      <p className="text-[22px] font-bold text-ds-ink font-space">
                        {selected.section.name} · Row {rowLabel(selected.row)} · Seat {selected.seat}
                      </p>
                    </div>
                    <dl className="space-y-2 text-[13px]">
                      <Info label="Ticket ID" value={selected.registration.registration_number} mono />
                      <Info label="Booked by" value={personName(selected.registration)} />
                      <Info label="Email" value={selected.registration.person?.email} />
                      <Info label="Phone" value={selected.registration.person?.phone} />
                      <Info label="Price" value={formatPaiseToINR(Number(meta(selected.registration, 'ticket_price_amount')) || 0)} />
                      <Info label="Payment" value={meta(selected.registration, 'payment_id') || 'Free / not paid online'} mono />
                      <Info label="Booked" value={selected.registration.registered_at ? new Date(selected.registration.registered_at).toLocaleString('en-IN') : ''} />
                    </dl>
                    {sameOrder.length > 1 && (
                      <p className="rounded-lg bg-slate-50 px-3 py-2 text-[12px] text-ds-muted">
                        Same order: {sameOrder.map((s) => `${s.section.name} ${seatText(s)}`).join(', ')}
                      </p>
                    )}
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirming([selected.registration])}
                        className="h-10 rounded-lg border border-red-200 text-[13px] font-semibold text-red-700 hover:bg-red-50"
                      >
                        Cancel this ticket
                      </button>
                      {sameOrder.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setConfirming(sameOrder.map((s) => s.registration))}
                          className="h-10 rounded-lg border border-red-200 text-[13px] font-semibold text-red-700 hover:bg-red-50"
                        >
                          Cancel all {sameOrder.length} seats in this order
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="text-center font-jakarta">
                    <span className="material-symbols-outlined text-4xl text-ds-muted">touch_app</span>
                    <p className="mt-2 text-[14px] font-semibold text-ds-ink">Select a booked seat</p>
                    <p className="mt-1 text-[12px] text-ds-muted">Click a dark seat on the map or a row in the list to see who booked it and cancel it.</p>
                  </div>
                )}
              </aside>
            </div>

            {/* List */}
            <section className="bg-white border border-ds-line rounded-2xl shadow-xs">
              <div className="flex flex-wrap items-center gap-3 border-b border-ds-line px-5 py-3">
                <h2 className="mr-auto text-[15px] font-bold text-ds-ink font-space">
                  {list.length} {list.length === 1 ? 'seat' : 'seats'}
                </h2>
                <label className="flex items-center gap-2 text-[13px] text-ds-muted font-jakarta">
                  <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
                  Show cancelled
                </label>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, email, phone, seat or ticket ID"
                  className="h-9 w-full sm:w-80 rounded-lg border border-ds-line px-3 text-[13px] font-jakarta"
                />
              </div>
              {list.length === 0 ? (
                <p className="px-5 py-10 text-center text-[14px] text-ds-muted font-jakarta">
                  {active.length === 0 ? 'No seats booked yet.' : 'No seats match your search.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px] font-jakarta">
                    <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-ds-muted">
                      <tr>
                        <th className="px-5 py-2.5">Seat</th>
                        <th className="px-3 py-2.5">Ticket ID</th>
                        <th className="px-3 py-2.5">Booked by</th>
                        <th className="px-3 py-2.5">Phone</th>
                        <th className="px-3 py-2.5">Price</th>
                        <th className="px-3 py-2.5">Booked</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-5 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((s) => {
                        const isActive = s.registration.status === 'confirmed' || s.registration.status === 'pending';
                        return (
                          <tr
                            key={s.registration.id}
                            onClick={() => isActive && setSelectedKey(s.key)}
                            className={`border-t border-ds-line ${isActive ? 'cursor-pointer hover:bg-slate-50' : 'text-ds-muted'} ${selectedKey === s.key && isActive ? 'bg-indigo-50/60' : ''}`}
                          >
                            <td className="px-5 py-2.5 font-semibold text-ds-ink">
                              {s.section.name} · {seatText(s)}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[12px]">{s.registration.registration_number}</td>
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-ds-ink">{personName(s.registration)}</div>
                              <div className="text-[12px] text-ds-muted">{s.registration.person?.email}</div>
                            </td>
                            <td className="px-3 py-2.5">{s.registration.person?.phone || '—'}</td>
                            <td className="px-3 py-2.5">{formatPaiseToINR(Number(meta(s.registration, 'ticket_price_amount')) || 0)}</td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {s.registration.registered_at ? new Date(s.registration.registered_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''}
                            </td>
                            <td className="px-3 py-2.5">
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                                {isActive ? 'Booked' : 'Cancelled · seat released'}
                              </span>
                            </td>
                            <td className="px-5 py-2.5 text-right">
                              {isActive && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirming([s.registration]);
                                  }}
                                  className="text-[12px] font-semibold text-red-700 hover:underline"
                                >
                                  Cancel
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Confirm cancellation */}
      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="cancel-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl font-jakarta">
            <h2 id="cancel-title" className="text-[18px] font-bold text-ds-ink font-space">
              Cancel {confirming.length === 1 ? 'this ticket' : `${confirming.length} tickets`}?
            </h2>
            <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto text-[13px] text-ds-ink">
              {confirming.map((r) => (
                <li key={r.id}>
                  <span className="font-semibold">{meta(r, 'seat_label') || r.registration_number}</span>
                  <span className="text-ds-muted"> · {r.registration_number} · {personName(r)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[13px] text-ds-muted">
              The {confirming.length === 1 ? 'ticket and its QR code stop' : 'tickets and their QR codes stop'} working, and the{' '}
              {confirming.length === 1 ? 'seat goes' : 'seats go'} back on sale straight away. This does not refund the payment: refund it from
              your Razorpay dashboard if needed.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirming(null)}
                disabled={cancelling}
                className="h-10 rounded-lg border border-ds-line px-4 text-[13px] font-semibold text-ds-ink"
              >
                Keep {confirming.length === 1 ? 'ticket' : 'tickets'}
              </button>
              <button
                type="button"
                onClick={() => cancel(confirming)}
                disabled={cancelling}
                className="h-10 rounded-lg bg-red-600 px-4 text-[13px] font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {cancelling ? 'Cancelling...' : `Cancel and release ${confirming.length === 1 ? 'seat' : 'seats'}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Info({ label, value, mono = false }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ds-muted">{label}</dt>
      <dd className={`text-right font-medium text-ds-ink break-all ${mono ? 'font-mono text-[12px]' : ''}`}>{value || '—'}</dd>
    </div>
  );
}

function TierTile({
  label,
  color,
  booked,
  total,
  revenue,
  active,
  onClick,
}: {
  label: string;
  color: string;
  booked: number;
  total: number;
  revenue: number;
  active: boolean;
  onClick: () => void;
}) {
  const pct = total ? Math.round((booked / total) * 100) : 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-2xl border bg-white p-4 text-left shadow-xs transition-colors font-jakarta ${active ? 'border-ds-accent ring-2 ring-ds-accent/20' : 'border-ds-line hover:border-ds-accent/50'}`}
    >
      <span className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-ds-muted">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} aria-hidden="true" />
        {label}
      </span>
      <span className="mt-2 block text-[24px] font-bold text-ds-ink font-space">
        {booked.toLocaleString('en-IN')}
        <span className="text-[13px] font-medium text-ds-muted"> / {total.toLocaleString('en-IN')}</span>
      </span>
      <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-slate-100">
        <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </span>
      <span className="mt-2 block text-[12px] text-ds-muted">{formatPaiseToINR(revenue)} booked</span>
    </button>
  );
}

/** A tier's seats for the organizer: booked seats filled in, clickable for details. */
function OrganizerSection({
  section,
  color,
  booked,
  selectedKey,
  onSelect,
}: {
  section: SeatSection;
  color: string;
  booked: Map<string, BookedSeat>;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const rows = Array.from({ length: section.rows }, (_, i) => i + 1);
  return (
    <div className="flex flex-col items-center gap-1.5">
      <p className="mb-1 flex items-center gap-2 text-[13px] font-bold text-ds-ink font-space">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} aria-hidden="true" />
        {section.name}
      </p>
      {rows.map((row) => (
        <div key={row} className="flex items-center gap-[3px]">
          <span className="w-5 text-center text-[10px] font-bold text-ds-muted">{rowLabel(row)}</span>
          {Array.from({ length: section.seatsPerRow }, (_, i) => {
            const number = i + 1;
            const key = seatKey(section, row, number);
            const seat = booked.get(key);
            const aisle = section.aisleAfter && number === section.aisleAfter ? 10 : 0;
            return seat ? (
              <button
                key={number}
                type="button"
                onClick={() => onSelect(key)}
                title={`${section.name} ${rowLabel(row)}${number} · ${personName(seat.registration)}`}
                aria-label={`${section.name} row ${rowLabel(row)} seat ${number}, booked by ${personName(seat.registration)}`}
                className="h-3.5 w-3.5 shrink-0 rounded-[3px]"
                style={{
                  marginRight: aisle,
                  background: color,
                  outline: selectedKey === key ? '2px solid #111827' : undefined,
                  outlineOffset: 1,
                }}
              />
            ) : (
              <span
                key={number}
                title={`${section.name} ${rowLabel(row)}${number} · free`}
                className="h-3.5 w-3.5 shrink-0 rounded-[3px] border border-slate-200"
                style={{ marginRight: aisle }}
              />
            );
          })}
          <span className="w-5 text-center text-[10px] font-bold text-ds-muted">{rowLabel(row)}</span>
        </div>
      ))}
    </div>
  );
}
