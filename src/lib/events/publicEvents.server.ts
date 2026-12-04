import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/** Published events as shown to the public (Live events page and the landing page). */

export interface PublicEvent {
  id: string;
  name: string;
  slug: string;
  type: string | null;
  format: string | null;
  start_date: string | null;
  start_time: string | null;
  end_date: string | null;
  location: string | null;
  description: string | null;
  flyer_url: string | null;
  website: { status?: string } | null;
  /** Sells paid tickets right now (so the card says "Book tickets") */
  sellsTickets?: boolean;
}

// The admin client bypasses RLS, so select only fields that are already public on each event page.
const PUBLIC_COLUMNS =
  'id,name,slug,type,format,start_date,start_time,end_date,location,description,flyer_url,website';

export async function loadPublishedEvents(): Promise<PublicEvent[] | null> {
  try {
    const { data, error } = await createAdminClient()
      .from('events')
      .select(PUBLIC_COLUMNS)
      .eq('status', 'published')
      .order('start_date', { ascending: true, nullsFirst: false });
    if (error) throw error;
    const events = (data ?? []) as PublicEvent[];
    // Events selling paid tickets get a "Book tickets" button instead of "View & register".
    if (events.length) {
      const { data: paid } = await createAdminClient()
        .from('event_ticket_types')
        .select('event_id')
        .in('event_id', events.map((e) => e.id))
        .eq('is_active', true)
        .eq('visibility', 'public')
        .eq('ticket_type', 'paid');
      const selling = new Set((paid ?? []).map((t) => t.event_id as string));
      for (const e of events) e.sellsTickets = selling.has(e.id);
    }
    return events;
  } catch (err) {
    console.error('Could not load published events', err);
    return null;
  }
}


/** Upcoming and ongoing events (soonest first) and past ones (latest first), by Indian date. */
export function splitEvents(events: PublicEvent[]) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const upcoming = events.filter((e) => !e.start_date || (e.end_date || e.start_date) >= today);
  const past = events.filter((e) => e.start_date && (e.end_date || e.start_date) < today).reverse();
  return { upcoming, past };
}
