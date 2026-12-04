-- Ticket sending, part 4: count a try when it starts, not when it reports failure.
--
-- A send that got the Worker killed (exceeded CPU) never reported back, so its try was never
-- counted: the every-minute retry took it again and again, was killed every time, and every booking
-- listed after it waited forever. Now each claim counts a try (10 at most per channel), a finished
-- send only marks success, and bookings with the fewest tries are listed first.

create or replace function public.claim_ticket_delivery(p_registration_id uuid, p_channel text, p_lease_seconds int default 60)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed uuid;
begin
  if p_channel not in ('whatsapp', 'email') then
    raise exception 'unknown channel %', p_channel;
  end if;
  update registrations
     set metadata = coalesce(metadata, '{}'::jsonb)
                    || jsonb_build_object(
                         p_channel || '_lease_at', now(),
                         p_channel || '_attempts', coalesce((metadata ->> (p_channel || '_attempts'))::int, 0) + 1)
                    || case when p_channel = 'whatsapp' then jsonb_build_object('whatsapp_opt_in', true) else '{}'::jsonb end
   where id = p_registration_id
     and (metadata ->> (p_channel || '_sent_at')) is null
     and coalesce((metadata ->> (p_channel || '_attempts'))::int, 0) < 10
     and ((metadata ->> (p_channel || '_lease_at')) is null
          or (metadata ->> (p_channel || '_lease_at'))::timestamptz < now() - make_interval(secs => p_lease_seconds))
  returning id into claimed;
  return claimed is not null;
end;
$$;

create or replace function public.finish_ticket_delivery(p_registration_id uuid, p_channel text, p_sent boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_channel not in ('whatsapp', 'email') then
    raise exception 'unknown channel %', p_channel;
  end if;
  update registrations
     set metadata = (coalesce(metadata, '{}'::jsonb) - (p_channel || '_lease_at'))
                    || case when p_sent then jsonb_build_object(p_channel || '_sent_at', now()) else '{}'::jsonb end
   where id = p_registration_id;
end;
$$;

create or replace function public.pending_ticket_deliveries(p_limit int default 50)
returns table (registration_id uuid, event_id uuid, payment_order_id text)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.event_id, r.metadata ->> 'payment_order_id'
    from registrations r
   where r.created_at > greatest(now() - interval '2 days', timestamptz '2026-12-04 10:30:00+00')
     and r.metadata ? 'payment_order_id'
     and r.cancelled_at is null
     and exists (select 1 from qr_credentials q where q.registration_id = r.id and q.status = 'active')
     and (
       ((r.metadata ->> 'whatsapp_sent_at') is null and coalesce((r.metadata ->> 'whatsapp_attempts')::int, 0) < 10
         and ((r.metadata ->> 'whatsapp_lease_at') is null or (r.metadata ->> 'whatsapp_lease_at')::timestamptz < now() - interval '20 seconds'))
       or
       ((r.metadata ->> 'email_sent_at') is null and coalesce((r.metadata ->> 'email_attempts')::int, 0) < 10
         and ((r.metadata ->> 'email_lease_at') is null or (r.metadata ->> 'email_lease_at')::timestamptz < now() - interval '20 seconds'))
     )
   order by greatest(coalesce((r.metadata ->> 'whatsapp_attempts')::int, 0), coalesce((r.metadata ->> 'email_attempts')::int, 0)), r.created_at
   limit greatest(1, least(p_limit, 200));
$$;
