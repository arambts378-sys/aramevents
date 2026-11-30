/**
 * The organizer's seating / entry plan of the venue (tiers, stage, gates), shown full size under
 * the venue details. Tapping it opens the original image so visitors can zoom in on a phone.
 */
export function VenueLayout({ src, title, className = '' }: { src?: unknown; title?: unknown; className?: string }) {
  if (typeof src !== 'string' || !src.trim()) return null;
  const heading = (typeof title === 'string' && title.trim()) || 'Venue layout';
  return (
    <figure className={'mt-8 overflow-hidden border border-[var(--website-border,#e5e5e5)] bg-[var(--website-surface,#fff)] ' + className} style={{ borderRadius: 'var(--website-card-radius, 16px)' }}>
      <figcaption className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--website-border,#e5e5e5)] px-6 py-4">
        <span className="flex items-center gap-2 text-lg font-bold">
          <span className="material-symbols-outlined text-[22px] text-[var(--website-primary,currentColor)]" aria-hidden="true">event_seat</span>
          {heading}
        </span>
        <a href={src} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--website-primary,currentColor)] hover:underline">
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">zoom_in</span>
          View full size
        </a>
      </figcaption>
      <a href={src} target="_blank" rel="noopener noreferrer" className="block bg-white p-3 @min-[48rem]:p-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={heading} loading="lazy" className="mx-auto h-auto max-h-[1100px] w-full max-w-3xl object-contain" />
      </a>
    </figure>
  );
}
