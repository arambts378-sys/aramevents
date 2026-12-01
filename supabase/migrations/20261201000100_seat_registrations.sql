-- Reserved seating lets one buyer book up to 5 seats in one order, and each seat is its own
-- registration (own ticket ID and QR code). The one-active-registration-per-person rule stays for
-- every other booking; seated registrations are guarded per seat instead, so a seat can never be
-- sold twice even if two bookings race.

drop index if exists public.unique_active_registration;

create unique index unique_active_registration
  on public.registrations (event_id, person_id)
  where status in ('pending', 'confirmed') and (metadata->>'seat_key') is null;

create unique index if not exists unique_active_seat
  on public.registrations (event_id, (metadata->>'seat_key'))
  where status in ('pending', 'confirmed') and (metadata->>'seat_key') is not null;
