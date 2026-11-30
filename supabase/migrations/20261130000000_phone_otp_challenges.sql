-- One-time codes sent on WhatsApp to verify a ticket buyer's mobile number before booking.
-- Only the server (service role) reads or writes this table; codes are stored as HMAC hashes.
create table if not exists public.phone_otp_challenges (
  id uuid primary key default gen_random_uuid(),
  phone text not null,                 -- international digits, e.g. 919876543210
  otp_hash text not null,
  expires_at timestamptz not null,
  attempt_count integer not null default 0,
  max_attempts integer not null default 5,
  verified_at timestamptz,
  request_ip_hash text,
  created_at timestamptz not null default now()
);

create index if not exists phone_otp_challenges_phone_created_idx on public.phone_otp_challenges (phone, created_at desc);
create index if not exists phone_otp_challenges_ip_created_idx on public.phone_otp_challenges (request_ip_hash, created_at desc);

alter table public.phone_otp_challenges enable row level security;
revoke all on public.phone_otp_challenges from anon, authenticated;
