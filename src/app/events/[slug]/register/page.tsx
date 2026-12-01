import React from 'react';
import PublicRegistrationClient from '@/components/event/PublicRegistrationClient';
import { createAdminClient } from '@/lib/supabase/admin';
import { isPublicRegistrationEnabled } from '@/lib/security/publicRegistration';
import Link from 'next/link';
import { resolveWebsiteTheme, websiteThemeTokens } from '@/lib/events/websiteTheme';
import { razorpayStatus } from '@/lib/payments/razorpay';
import { whatsappTicketsEnabled } from '@/services/whatsappTickets.server';
import { phoneOtpEnabled } from '@/services/phoneOtp.server';
import { seatMapForTickets } from '@/lib/seating/seatMap';

export default async function PublicRegistrationPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ as?: string | string[]; ticket?: string | string[] }>;
}) {
  const resolvedParams = await params;
  const slug = resolvedParams.slug;
  const { as, ticket } = await searchParams;
  
  const supabase = createAdminClient();
  
  const eventColumns = 'id,name,type,format,start_date,start_time,end_date,end_time,timezone,location,description';
  let { data: event, error: eventError } = await supabase
    .from('events')
    .select(eventColumns)
    .eq('slug', slug)
    .maybeSingle();

  if (!event && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug)) {
    const byId = await supabase
      .from('events')
      .select(eventColumns)
      .eq('id', slug)
      .maybeSingle();
    event = byId.data;
    eventError = byId.error;
  }

  if (eventError || !event) {
    return (
      <div className="min-h-screen bg-surface-container-lowest flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-white p-8 rounded-2xl border border-outline-variant/40 text-center shadow-sm">
          <span className="material-symbols-outlined text-6xl text-on-surface-variant mb-4">event_busy</span>
          <h1 className="text-title-lg font-bold text-on-surface mb-2">Registration Unavailable</h1>
          <p className="text-body-md text-on-surface-variant mb-8">Event not found.</p>
          <Link href="/app" className="px-6 py-2.5 bg-surface-container-highest text-on-surface font-bold rounded-lg hover:bg-surface-variant transition-colors">
            Return to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  // Rendering the public page must not enable registrations as a side effect.
  const { data: settings, error: settingsError } = await supabase
    .from('event_registration_settings')
    .select('*')
    .eq('event_id', event.id)
    .maybeSingle();

  if (settingsError || !isPublicRegistrationEnabled(settings)) {
    return (
      <div className="min-h-screen bg-surface-container-lowest flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-white p-8 rounded-2xl border border-outline-variant/40 text-center shadow-sm">
          <span className="material-symbols-outlined text-6xl text-on-surface-variant mb-4">event_busy</span>
          <h1 className="text-title-lg font-bold text-on-surface mb-2">Registration Unavailable</h1>
          <p className="text-body-md text-on-surface-variant mb-8">Registration is currently closed for this event.</p>
          <Link href={`/events/${encodeURIComponent(slug)}`} className="px-6 py-2.5 bg-surface-container-highest text-on-surface font-bold rounded-lg hover:bg-surface-variant transition-colors">
            Return to Event Page
          </Link>
        </div>
      </div>
    );
  }
  // 3. Fetch Walkathon distances if applicable
  let walkathonDistances: any[] = [];
  if (event.type === 'Walkathon') {
    const { data: distances } = await supabase
      .from('walkathon_distance_categories')
      .select('*')
      .eq('event_id', event.id)
      .eq('is_active', true)
      .order('distance_km', { ascending: true });
      
    if (distances) {
      walkathonDistances = distances;
    }
  }

  // 4. Fetch available tickets for this event (Sanitized public availability)
  let tickets: any[] = [];
  try {
    const { data: ticketData, error: ticketError } = await supabase.rpc('get_event_ticket_availability', {
      p_event_id: event.id
    });
    if (!ticketError && Array.isArray(ticketData)) {
      tickets = ticketData;
    } else {
      // Fallback direct query if RPC is not yet created
      const { data: fallbackTickets } = await supabase
        .from('event_ticket_types')
        .select('id, event_id, name, description, ticket_type, price_amount, currency, quantity_total, min_per_order, max_per_order, sales_start_at, sales_end_at')
        .eq('event_id', event.id)
        .eq('is_active', true)
        .eq('visibility', 'public')
        .order('price_amount', { ascending: true });
      if (fallbackTickets) {
        tickets = fallbackTickets.map((t: any) => ({
          ...t,
          quantity_sold: 0,
          quantity_remaining: t.quantity_total,
          status: 'on_sale'
        }));
      }
    }
  } catch (tErr) {
    console.warn('Could not load tickets for public registration:', tErr);
  }

  // 5. Sponsor and partner packages. Prices are public; who has bought them is not.
  const { data: sponsorPackages } = await supabase
    .from('event_sponsor_packages')
    .select('id, kind, name, amount, description')
    .eq('event_id', event.id)
    .eq('is_active', true)
    .order('amount', { ascending: false });

  // The registration page wears the event website's theme: the published version, or the draft
  // the organizer is still editing when the site is not published yet.
  const { data: websiteRow } = await supabase.from('events').select('website').eq('id', event.id).maybeSingle();
  const website = (websiteRow?.website ?? null) as { published?: unknown; draft?: unknown; templateId?: string } | null;
  const websiteConfig = website?.published ?? website?.draft ?? (website?.templateId ? website : null);
  const themeStyle = websiteConfig ? websiteThemeTokens(resolveWebsiteTheme(websiteConfig)) : undefined;
  // The seating / entry plan the organizer added to the website's venue section, if any.
  const venueContent = ((websiteConfig as { sections?: { type?: string; content?: Record<string, unknown> | null }[] } | null)?.sections ?? [])
    .find((section) => section?.type === 'venue')?.content;
  const layoutSrc = typeof venueContent?.layoutImage === 'string' ? venueContent.layoutImage.trim() : '';
  const layoutTitle = typeof venueContent?.layoutTitle === 'string' ? venueContent.layoutTitle.trim() : '';
  const venueLayout = layoutSrc ? { src: layoutSrc, title: layoutTitle || 'Venue layout' } : null;

  // Reserved seating: a seat map whose tiers match the event's tickets. Read on its own, so the
  // page still works where the seat_map column does not exist yet.
  const { data: seatRow } = await supabase.from('events').select('seat_map').eq('id', event.id).maybeSingle();
  const seatMap = seatMapForTickets((seatRow as { seat_map?: unknown } | null)?.seat_map, tickets.map((t: { id: string }) => t.id));

  return (
    <PublicRegistrationClient
      themeStyle={themeStyle}
      paymentsEnabled={(await razorpayStatus()).ready}
      whatsappEnabled={whatsappTicketsEnabled()}
      event={event}
      settings={settings} 
      slug={slug} 
      walkathonDistances={walkathonDistances} 
      isWalkathon={event?.type === 'Walkathon'}
      tickets={tickets}
      sponsorPackages={sponsorPackages || []}
      initialRole={as === 'sponsor' || as === 'partner' ? as : 'attendee'}
      initialTicketId={typeof ticket === 'string' ? ticket : undefined}
      venueLayout={venueLayout}
      phoneOtpRequired={phoneOtpEnabled()}
      seatMap={seatMap}
      isConcert={/concert/i.test(event.type || '') || (websiteConfig as { templateId?: string } | null)?.templateId === 'concert'}
    />
  );
}
