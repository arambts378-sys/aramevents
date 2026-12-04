import type { Metadata } from 'next';
import { loadPublishedEvents, splitEvents } from '@/lib/events/publicEvents.server';
import { EventCard } from '@/components/marketing/PublicEventCard';

export const metadata: Metadata = {
  title: 'Live events',
  description: 'Browse events published on Aram Events and register online.',
};

// Always read the current list, so a newly published (or unpublished) event shows up straight away.
export const dynamic = 'force-dynamic';

export default async function LiveEventsPage() {
  const events = await loadPublishedEvents();
  const { upcoming, past } = splitEvents(events ?? []);

  return (
    <div data-assist-tip="live-events" className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-sm font-bold uppercase tracking-[0.14em] text-ds-accent-strong">Live events</p>
        <h1 className="mt-4 text-4xl font-bold tracking-tight text-ds-ink sm:text-5xl">Find an event</h1>
        <p className="mx-auto mt-5 max-w-xl leading-7 text-ds-muted">
          Every event published on Aram Events. Open one to see the details and register.
        </p>
      </div>

      {events === null ? (
        <p className="mt-12 text-center text-ds-muted">Events could not be loaded right now. Please try again shortly.</p>
      ) : events.length === 0 ? (
        <p className="mt-12 text-center text-ds-muted">No events are published yet. Check back soon.</p>
      ) : (
        <>
          <section aria-labelledby="upcoming-heading" className="mt-12">
            <h2 id="upcoming-heading" className="text-xl font-bold text-ds-ink">
              Upcoming &amp; ongoing <span className="font-medium text-ds-muted">({upcoming.length})</span>
            </h2>
            {upcoming.length === 0 ? (
              <p className="mt-4 text-ds-muted">No upcoming events right now.</p>
            ) : (
              <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {upcoming.map((e) => (
                  <EventCard key={e.id} event={e} />
                ))}
              </div>
            )}
          </section>

          {past.length > 0 && (
            <section aria-labelledby="past-heading" className="mt-14">
              <h2 id="past-heading" className="text-xl font-bold text-ds-ink">
                Past events <span className="font-medium text-ds-muted">({past.length})</span>
              </h2>
              <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {past.map((e) => (
                  <EventCard key={e.id} event={e} past />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
