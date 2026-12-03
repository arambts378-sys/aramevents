"use client";

import React, { useState } from 'react';

/*
 * A ticket on the confirmation page, shown as the server-drawn ticket image: exactly the picture
 * the buyer gets in the email and on WhatsApp, so the ticket looks the same everywhere. "Download
 * ticket" saves that same image.
 */

export function ticketFileName(registrationNumber: string, label?: string | null) {
  const part = (label || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `Ticket-${part ? `${part}-` : ''}${registrationNumber}.png`;
}

/** The ticket image's bytes (for downloads and the "Download all" zip). */
export async function fetchTicketImage(imageUrl: string): Promise<Uint8Array> {
  const res = await fetch(imageUrl, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`Ticket image ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function saveBytes(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export { saveBytes as saveDownload };

export function TicketImageView({
  imageUrl,
  registrationNumber,
  label,
  brand,
}: {
  imageUrl: string;
  registrationNumber: string;
  /** Seat or ticket type, for the alt text and file name */
  label?: string | null;
  /** The event's colour for the download button */
  brand?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      saveBytes(await fetchTicketImage(imageUrl), ticketFileName(registrationNumber, label), 'image/png');
    } catch {
      setError('The ticket could not be downloaded. Use Print / PDF instead.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex w-full flex-col items-center">
      <div className="relative w-full max-w-[364px]">
        {!loaded && !failed && (
          <div className="flex aspect-[364/672] w-full items-center justify-center rounded-[18px] bg-black/[0.04]">
            <span className="material-symbols-outlined animate-spin text-[28px] text-black/40" aria-hidden="true">progress_activity</span>
          </div>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element -- server-drawn ticket image */}
        <img
          src={imageUrl}
          alt={`Ticket ${registrationNumber}${label ? `, ${label}` : ''}`}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`h-auto w-full ${loaded ? '' : 'absolute inset-0 opacity-0'}`}
        />
        {failed && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-center text-[13px] text-red-700">
            The ticket image could not load. Your ticket number is {registrationNumber}; it is also in your email.
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 max-w-[360px] rounded-lg bg-red-50 px-3 py-2 text-center text-[13px] text-red-700 print:hidden">
          {error}
        </p>
      )}

      <div className="mt-4 flex w-full max-w-[384px] flex-col gap-2.5 px-3 sm:flex-row print:hidden">
        <button
          type="button"
          onClick={download}
          disabled={busy || !loaded}
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[var(--website-button-radius,12px)] px-4 text-[14px] font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
          style={{ backgroundColor: brand || '#5A3DE0' }}
        >
          <span className={`material-symbols-outlined text-[19px] ${busy ? 'animate-spin' : ''}`} aria-hidden="true">
            {busy ? 'progress_activity' : 'download'}
          </span>
          {busy ? 'Preparing…' : 'Download ticket'}
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          disabled={!loaded}
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[var(--website-button-radius,12px)] border border-[#E7E4EC] bg-white px-4 text-[14px] font-semibold text-[#16151A] transition hover:bg-black/[0.03] active:scale-[0.99] disabled:opacity-60"
        >
          <span className="material-symbols-outlined text-[19px]" aria-hidden="true">print</span>
          <span className="whitespace-nowrap">Print / PDF</span>
        </button>
      </div>
    </div>
  );
}
