import Link from 'next/link';
import { loadPublishedEvents, splitEvents } from '@/lib/events/publicEvents.server';
import { EventCard } from './PublicEventCard';

/**
 * Live events on the landing page: the next few published events, so visitors can book straight
 * away. Shows nothing when there are none (or they cannot be loaded), so the page never looks empty.
 */
export async function LiveEventsSection() {
  const events = await loadPublishedEvents();
  const { upcoming } = splitEvents(events ?? []);
  if (!upcoming.length) return null;
  const shown = upcoming.slice(0, 3);

  return (
    <section id="live-events" aria-labelledby="landing-live-events" className="scroll-mt-24 bg-ds-canvas px-5 py-14 sm:px-8 sm:py-20">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.14em] text-ds-accent-strong">
              <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60 motion-reduce:hidden" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
              </span>
              Live events
            </p>
            <h2 id="landing-live-events" className="mt-3 text-3xl font-bold tracking-tight text-ds-ink sm:text-4xl">
              Book your next event
            </h2>
            <p className="mt-2 max-w-xl text-ds-muted">Events open for registration on Aram Events right now.</p>
          </div>
          <Link
            href="/live-events"
            className="inline-flex items-center gap-1.5 rounded-xl border border-ds-line bg-white px-4 py-2.5 text-sm font-bold text-ds-accent-strong transition-colors hover:border-ds-accent/50 hover:bg-ds-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-accent"
          >
            See all events
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_forward</span>
          </Link>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </div>
      </div>
    </section>
  );
}
