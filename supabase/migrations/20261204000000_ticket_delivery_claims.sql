-- Sending a ticket (WhatsApp, email) exactly once, whoever tries first: the payment webhook or the
-- buyer's confirmation page. A sender claims a ticket for a short lease, sends, then marks it sent
-- (or frees it if sending failed). A lease left by a sender that was cut off expires on its own.
-- Kept in registrations.metadata as <channel>_sent_at / <channel>_lease_at.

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

revoke all on function public.claim_ticket_delivery(uuid, text, int) from public, anon, authenticated;
revoke all on function public.finish_ticket_delivery(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_ticket_delivery(uuid, text, int) to service_role;
grant execute on function public.finish_ticket_delivery(uuid, text, boolean) to service_role;
