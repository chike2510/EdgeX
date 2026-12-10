-- EdgeX Arbitrage & Quant Engine — initial persistent market-data schema.
-- Apply in Supabase SQL editor. Keep the service-role key server-side only.
create extension if not exists pgcrypto;

create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  venue_key text not null unique,
  name text not null,
  venue_type text not null check (venue_type in ('bookmaker','sports_exchange','crypto_exchange','forex_broker','event_market','data_provider')),
  country_code text, website_url text, enabled boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  domain text not null check (domain in ('sports','crypto','forex','events','other')),
  canonical_key text not null, name text not null, competition text,
  starts_at timestamptz, status text, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), unique(domain, canonical_key)
);

create table if not exists public.markets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.events(id) on delete set null,
  domain text not null, market_key text not null, market_name text not null,
  settlement_rules text, expires_at timestamptz, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), unique(domain, market_key)
);

create table if not exists public.price_observations (
  id bigint generated always as identity primary key,
  domain text not null, source text not null, source_event_id text not null,
  market_key text not null, outcome_key text not null,
  price numeric(24,12) not null check (price > 0),
  price_type text not null default 'decimal_odds', currency text,
  observed_at timestamptz not null, event_start_at timestamptz,
  metadata jsonb not null default '{}'::jsonb, ingested_at timestamptz not null default now(),
  unique(source, source_event_id, market_key, outcome_key, observed_at)
);
create index if not exists price_observations_domain_time_idx on public.price_observations(domain, observed_at desc);
create index if not exists price_observations_market_time_idx on public.price_observations(market_key, observed_at desc);
create index if not exists price_observations_event_idx on public.price_observations(source, source_event_id);

create table if not exists public.orderbook_snapshots (
  id bigint generated always as identity primary key,
  venue_key text not null, instrument_key text not null, observed_at timestamptz not null,
  bids jsonb not null default '[]'::jsonb, asks jsonb not null default '[]'::jsonb,
  sequence_number text, metadata jsonb not null default '{}'::jsonb,
  ingested_at timestamptz not null default now(), unique(venue_key, instrument_key, observed_at)
);
create index if not exists orderbook_instrument_time_idx on public.orderbook_snapshots(instrument_key, observed_at desc);

create table if not exists public.fee_schedules (
  id uuid primary key default gen_random_uuid(),
  venue_key text not null, product_key text not null default 'default',
  maker_fee numeric(12,8) not null default 0, taker_fee numeric(12,8) not null default 0,
  fixed_fee numeric(24,8) not null default 0, withdrawal_fee numeric(24,8) not null default 0,
  effective_from timestamptz not null default now(), effective_to timestamptz,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists fee_schedules_lookup_idx on public.fee_schedules(venue_key, product_key, effective_from desc);

create table if not exists public.opportunities (
  id uuid primary key default gen_random_uuid(), opportunity_key text not null unique,
  domain text not null, strategy text not null, status text not null default 'CANDIDATE',
  gross_profit numeric(24,8), net_profit numeric(24,8), net_roi numeric(16,10),
  currency text, detected_at timestamptz not null default now(), expires_at timestamptz,
  payload jsonb not null default '{}'::jsonb
);
create index if not exists opportunities_status_time_idx on public.opportunities(status, detected_at desc);

create table if not exists public.opportunity_legs (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities(id) on delete cascade,
  venue_key text not null, outcome_key text, side text not null,
  requested_stake numeric(24,8), requested_quantity numeric(24,12),
  quoted_price numeric(24,12), fee_estimate numeric(24,8),
  payload jsonb not null default '{}'::jsonb
);

create table if not exists public.capital_accounts (
  id uuid primary key default gen_random_uuid(),
  venue_key text not null, account_label text not null default 'primary', currency text not null,
  available_balance numeric(24,8) not null default 0, reserved_balance numeric(24,8) not null default 0,
  updated_at timestamptz not null default now(), unique(venue_key, account_label, currency)
);

create table if not exists public.executions (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid references public.opportunities(id) on delete set null,
  venue_key text not null, external_order_id text, side text not null, status text not null,
  requested_quantity numeric(24,12), filled_quantity numeric(24,12) not null default 0,
  average_price numeric(24,12), fee_paid numeric(24,8) not null default 0,
  currency text, executed_at timestamptz, payload jsonb not null default '{}'::jsonb
);
create index if not exists executions_opportunity_idx on public.executions(opportunity_id);

create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  execution_id uuid not null references public.executions(id) on delete cascade,
  settled_at timestamptz not null default now(), gross_pnl numeric(24,8) not null default 0,
  fees numeric(24,8) not null default 0, net_pnl numeric(24,8) not null default 0,
  currency text, outcome text, payload jsonb not null default '{}'::jsonb
);

-- Enable RLS on every table. No public policies are created; server-side service role bypasses RLS.
alter table public.venues enable row level security;
alter table public.events enable row level security;
alter table public.markets enable row level security;
alter table public.fee_schedules enable row level security;
alter table public.price_observations enable row level security;
alter table public.orderbook_snapshots enable row level security;
alter table public.opportunities enable row level security;
alter table public.opportunity_legs enable row level security;
alter table public.capital_accounts enable row level security;
alter table public.executions enable row level security;
alter table public.settlements enable row level security;
