-- Ticket sending, part 2: give up on a channel after 5 failed tries, and list paid tickets whose
-- WhatsApp or email has not gone out, for the every-minute retry (/api/tickets/deliver-pending).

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
                    || jsonb_build_object(p_channel || '_lease_at', now())
                    || case when p_channel = 'whatsapp' then jsonb_build_object('whatsapp_opt_in', true) else '{}'::jsonb end
   where id = p_registration_id
     and (metadata ->> (p_channel || '_sent_at')) is null
     and coalesce((metadata ->> (p_channel || '_attempts'))::int, 0) < 5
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
                    || case
                         when p_sent then jsonb_build_object(p_channel || '_sent_at', now())
                         else jsonb_build_object(p_channel || '_attempts', coalesce((metadata ->> (p_channel || '_attempts'))::int, 0) + 1)
                       end
   where id = p_registration_id;
end;
$$;

-- Paid tickets from the last two days (and from when this started) still missing a WhatsApp
-- message or the booking email, that nobody is sending right now and that have tries left.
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
       ((r.metadata ->> 'whatsapp_sent_at') is null and coalesce((r.metadata ->> 'whatsapp_attempts')::int, 0) < 5
         and ((r.metadata ->> 'whatsapp_lease_at') is null or (r.metadata ->> 'whatsapp_lease_at')::timestamptz < now() - interval '45 seconds'))
       or
       ((r.metadata ->> 'email_sent_at') is null and coalesce((r.metadata ->> 'email_attempts')::int, 0) < 5
         and ((r.metadata ->> 'email_lease_at') is null or (r.metadata ->> 'email_lease_at')::timestamptz < now() - interval '45 seconds'))
     )
   order by r.created_at
   limit greatest(1, least(p_limit, 200));
$$;

revoke all on function public.pending_ticket_deliveries(int) from public, anon, authenticated;
grant execute on function public.pending_ticket_deliveries(int) to service_role;
