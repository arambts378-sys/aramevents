-- Ticket sending, part 3: every minute the database asks the site to send any paid ticket whose
-- WhatsApp message or email has not gone out (/api/tickets/deliver-pending). The key it sends is
-- random, made here and kept in Supabase Vault; the site checks it with ticket_delivery_key_valid.

create extension if not exists pg_net;
create extension if not exists pg_cron;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'ticket_delivery_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'ticket_delivery_key', 'Key for /api/tickets/deliver-pending');
  end if;
end $$;

create or replace function public.ticket_delivery_key_valid(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from vault.decrypted_secrets
     where name = 'ticket_delivery_key' and decrypted_secret = p_key
  );
$$;

revoke all on function public.ticket_delivery_key_valid(text) from public, anon, authenticated;
grant execute on function public.ticket_delivery_key_valid(text) to service_role;

select cron.unschedule('send-pending-tickets') where exists (select 1 from cron.job where jobname = 'send-pending-tickets');

select cron.schedule(
  'send-pending-tickets',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://aram.events/api/tickets/deliver-pending',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-delivery-key', (select decrypted_secret from vault.decrypted_secrets where name = 'ticket_delivery_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  )
  where exists (select 1 from public.pending_ticket_deliveries(1));
  $job$
);
