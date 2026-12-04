import Link from 'next/link';
import { eventCoverImage, eventListingDescription } from '@/lib/events/coverImage';
import type { PublicEvent } from '@/lib/events/publicEvents.server';

const formatDate = (date: string | null, time: string | null) => {
  if (!date) return 'Date to be announced';
  const d = new Date(`${date}T${time || '00:00'}`);
  const day = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  if (!time) return day;
  return `${day} · ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
};

export function EventCard({ event, past }: { event: PublicEvent; past?: boolean }) {
  // The registration form works without a published website, so fall back to it.
  const registerHref = `/events/${event.slug}/register`;
  const href = event.website?.status === 'published' ? `/events/${event.slug}` : registerHref;
  const book = !past && event.sellsTickets;
  const venue = event.format === 'Virtual' ? 'Online' : event.location || 'Venue to be announced';
  const cover = eventCoverImage(event.flyer_url, event.website);
  const description = eventListingDescription(event.description, event.website);

  return (
    <div
      className={`group relative flex flex-col overflow-hidden rounded-2xl border border-ds-line bg-white shadow-xs transition-all hover:-translate-y-0.5 hover:border-ds-accent/50 hover:shadow-md focus-within:ring-2 focus-within:ring-ds-accent ${
        past ? 'opacity-75' : ''
      }`}
    >
      {/*
        Fixed-size, poster-shaped frame (4:5) so every card in a row lines up and event posters, which
        are usually portrait, fill it edge to edge with no empty bands at the sides.
      */}
      <div className="relative aspect-[4/5] overflow-hidden bg-ds-accent-soft">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element -- flyers are user uploads on Supabase storage
          <img
            src={cover}
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.03]"
            loading="lazy"
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-ds-accent-soft to-white px-6 text-center">
            <span className="material-symbols-outlined text-[44px] text-ds-accent/70" aria-hidden="true">
              {event.format === 'Virtual' ? 'videocam' : 'event'}
            </span>
            <span className="line-clamp-2 text-base font-bold text-ds-accent-strong/80">{event.name}</span>
          </div>
        )}
        {event.type && (
          <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ds-ink backdrop-blur">
            {event.type}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="text-lg font-bold leading-snug text-ds-ink group-hover:text-ds-accent-strong">
          {/* The whole card opens the event; the stretched link covers it. */}
          <Link href={href} className="after:absolute after:inset-0 focus-visible:outline-none">
            {event.name}
          </Link>
        </h3>
        <p className="mt-2 flex items-center gap-1.5 text-sm text-ds-muted">
          <span className="material-symbols-outlined text-[17px]" aria-hidden="true">calendar_month</span>
          {formatDate(event.start_date, event.start_time)}
        </p>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-ds-muted">
          <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
            {event.format === 'Virtual' ? 'videocam' : 'location_on'}
          </span>
          <span className="truncate">{venue}</span>
        </p>
        {description && <p className="mt-3 line-clamp-2 text-sm leading-6 text-ds-muted">{description}</p>}
        {book ? (
          <div className="mt-auto pt-4">
            {/* Above the card's stretched link, so it goes straight to seat selection and payment. */}
            <Link
              href={registerHref}
              className="relative z-10 inline-flex h-10 items-center gap-1.5 rounded-xl bg-ds-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-ds-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-accent focus-visible:ring-offset-2"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">confirmation_number</span>
              Book tickets
            </Link>
          </div>
        ) : (
          <span className="mt-auto pt-4 text-sm font-semibold text-ds-accent-strong">
            {past ? 'View event' : 'View & register'} →
          </span>
        )}
      </div>
    </div>
  );
}

