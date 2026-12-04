import type { Metadata } from 'next';
import { Hero } from '@/components/marketing/Hero';
import { LiveEventsSection } from '@/components/marketing/LiveEventsSection';
import { ConnectedPlatformSection } from '@/components/marketing/ConnectedPlatformSection';
import { CreateEventSection } from '@/components/marketing/CreateEventSection';
import { EventOperationsSection } from '@/components/marketing/EventOperationsSection';
import { PeopleDataSection } from '@/components/marketing/PeopleDataSection';
import { FinalCTA } from '@/components/marketing/FinalCTA';

export const metadata: Metadata = {
  title: 'Event registration, tickets and check-in | Aram Events',
  description:
    'Build an event website, manage registrations and tickets, coordinate event teams, and check guests in with Aram Events.',
  openGraph: {
    title: 'Aram Events | Event registration, tickets and check-in',
    description:
      'Event websites, registration, ticket management, QR check-in and event analytics in one workspace.',
    type: 'website',
  },
};

// The live events section reads the current list, so a newly published event shows up straight away.
export const dynamic = 'force-dynamic';

export default function MarketingHomepage() {
  return (
    <div className="min-h-screen bg-ds-canvas font-sans antialiased text-ds-ink selection:bg-ds-accent selection:text-white">
      <Hero />
      <LiveEventsSection />
      <ConnectedPlatformSection />
      <CreateEventSection />
      <EventOperationsSection />
      <PeopleDataSection />
      <FinalCTA />
    </div>
  );
}
