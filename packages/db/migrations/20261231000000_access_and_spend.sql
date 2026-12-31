-- migrate:up

begin;

-- The domain user an approved account acts as. Matching on email alone let
-- anyone who registered an address inherit that person's row, because nothing
-- had proved the address was theirs. No foreign key on purpose, as in
-- 20260917000000: Better Auth owns when its tables change.
alter table core.users add column auth_user_id text unique;

-- Better Auth's rate-limit counters, in its own column names. In the database
-- rather than in memory so that a restart does not hand out a fresh allowance.
create table public.auth_rate_limits (
  id text primary key,
  key text not null unique,
  count integer not null,
  "lastRequest" bigint not null
);

-- Sign-in attempts per address, successful ones clearing the count. Beside
-- Better Auth's counters rather than among them: those are per IP and pruned
-- after a minute, and an attacker can change IP.
create table public.auth_sign_in_attempts (
  email text primary key,
  count integer not null,
  window_started_at timestamptz not null default now()
);

-- What model calls cost, by UTC day. A row is written before a call is sent,
-- at the most the call could cost, and settled to the reported cost after. A
-- call whose cost never became known keeps its reservation, so the daily cap
-- can be wrong only on the safe side.
create table research.spend_ledger (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null,
  amount_usd numeric(18,8) not null check (amount_usd >= 0),
  settled boolean not null default false,
  created_at timestamptz not null default now()
);
create index idx_spend_ledger_day on research.spend_ledger (spent_on);

commit;

-- migrate:down

begin;
drop table if exists research.spend_ledger;
drop table if exists public.auth_sign_in_attempts;
drop table if exists public.auth_rate_limits;
alter table core.users drop column if exists auth_user_id;
commit;
