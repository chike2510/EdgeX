-- EdgeX capital allocation and realized-return ledger.
alter table public.executions add column if not exists idempotency_key text;
create unique index if not exists executions_idempotency_key_idx
  on public.executions(idempotency_key) where idempotency_key is not null;
alter table public.settlements add column if not exists idempotency_key text;
create unique index if not exists settlements_idempotency_key_idx
  on public.settlements(idempotency_key) where idempotency_key is not null;

create table if not exists public.capital_allocations (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  account_id uuid not null references public.capital_accounts(id) on delete restrict,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  execution_id uuid references public.executions(id) on delete set null,
  venue_key text not null,
  currency text not null,
  amount numeric(24,8) not null check (amount >= 0),
  status text not null default 'reserved' check (status in ('reserved','released','consumed','cancelled')),
  reserved_at timestamptz not null default now(),
  released_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists capital_allocations_account_status_idx
  on public.capital_allocations(account_id, status, reserved_at desc);
create index if not exists capital_allocations_opportunity_idx
  on public.capital_allocations(opportunity_id);

create table if not exists public.capital_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null,
  account_id uuid not null references public.capital_accounts(id) on delete restrict,
  entry_type text not null check (entry_type in ('deposit','withdrawal','reserve','release','execution_fee','realized_pnl','adjustment')),
  amount numeric(24,8) not null,
  balance_after numeric(24,8),
  currency text not null,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  execution_id uuid references public.executions(id) on delete set null,
  external_ref text,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  unique(account_id, idempotency_key)
);
create index if not exists capital_ledger_account_time_idx
  on public.capital_ledger_entries(account_id, occurred_at desc);
create index if not exists capital_ledger_opportunity_idx
  on public.capital_ledger_entries(opportunity_id);

create table if not exists public.portfolio_snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_at timestamptz not null default now(),
  currency text not null,
  total_available numeric(24,8) not null default 0,
  total_reserved numeric(24,8) not null default 0,
  total_equity numeric(24,8) not null default 0,
  realized_pnl numeric(24,8) not null default 0,
  unrealized_pnl numeric(24,8) not null default 0,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists portfolio_snapshots_time_idx
  on public.portfolio_snapshots(currency, snapshot_at desc);

alter table public.capital_allocations enable row level security;
alter table public.capital_ledger_entries enable row level security;
alter table public.portfolio_snapshots enable row level security;
