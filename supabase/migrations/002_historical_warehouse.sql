-- EdgeX multi-sport historical research warehouse.
-- Designed for source-attributed fixture, team, player and lineup records.
create table if not exists public.data_sources (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  source_name text not null,
  sport text,
  data_domains text[] not null default '{}',
  license_name text,
  license_url text,
  attribution_required boolean not null default false,
  commercial_use_allowed boolean,
  model_training_allowed boolean,
  terms_reviewed_at timestamptz,
  terms_notes text,
  enabled boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.historical_fixtures (
  id uuid primary key default gen_random_uuid(),
  sport text not null,
  source text not null,
  source_fixture_id text not null,
  canonical_fixture_key text,
  competition_key text,
  competition_name text,
  country_code text,
  season text,
  kickoff_at timestamptz,
  home_team_key text,
  home_team_name text,
  away_team_key text,
  away_team_name text,
  home_score numeric(10,2),
  away_score numeric(10,2),
  status text,
  neutral_venue boolean,
  metadata jsonb not null default '{}'::jsonb,
  ingested_at timestamptz not null default now(),
  unique(source, source_fixture_id)
);
create index if not exists historical_fixtures_sport_competition_idx
  on public.historical_fixtures(sport, competition_key, season, kickoff_at desc);
create index if not exists historical_fixtures_canonical_idx
  on public.historical_fixtures(canonical_fixture_key);
create index if not exists historical_fixtures_teams_idx
  on public.historical_fixtures(home_team_key, away_team_key, kickoff_at desc);

create table if not exists public.historical_team_stats (
  id bigint generated always as identity primary key,
  sport text not null,
  source text not null,
  source_fixture_id text not null,
  team_key text not null,
  team_name text,
  stat_key text not null,
  stat_value numeric(24,8),
  unit text,
  metadata jsonb not null default '{}'::jsonb,
  ingested_at timestamptz not null default now(),
  unique(source, source_fixture_id, team_key, stat_key)
);
create index if not exists historical_team_stats_lookup_idx
  on public.historical_team_stats(sport, stat_key, team_key, source_fixture_id);

create table if not exists public.historical_player_stats (
  id bigint generated always as identity primary key,
  sport text not null,
  source text not null,
  source_fixture_id text not null,
  player_key text not null,
  player_name text,
  team_key text,
  team_name text,
  stat_key text not null,
  stat_value numeric(24,8),
  unit text,
  minutes_played numeric(10,2),
  started boolean,
  metadata jsonb not null default '{}'::jsonb,
  ingested_at timestamptz not null default now(),
  unique(source, source_fixture_id, player_key, stat_key)
);
create index if not exists historical_player_stats_lookup_idx
  on public.historical_player_stats(sport, player_key, stat_key, source_fixture_id);
create index if not exists historical_player_stats_team_idx
  on public.historical_player_stats(sport, team_key, stat_key, source_fixture_id);

create table if not exists public.historical_lineups (
  id bigint generated always as identity primary key,
  sport text not null,
  source text not null,
  source_fixture_id text not null,
  team_key text not null,
  player_key text not null,
  player_name text,
  position text,
  started boolean,
  minutes_played numeric(10,2),
  shirt_number text,
  metadata jsonb not null default '{}'::jsonb,
  ingested_at timestamptz not null default now(),
  unique(source, source_fixture_id, team_key, player_key)
);
create index if not exists historical_lineups_player_idx
  on public.historical_lineups(sport, player_key, source_fixture_id);

create table if not exists public.ingestion_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  dataset text not null,
  sport text,
  status text not null default 'started',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  records_received integer not null default 0,
  records_written integer not null default 0,
  error_count integer not null default 0,
  error_summary text,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists ingestion_runs_source_time_idx
  on public.ingestion_runs(source, started_at desc);

alter table public.data_sources enable row level security;
alter table public.historical_fixtures enable row level security;
alter table public.historical_team_stats enable row level security;
alter table public.historical_player_stats enable row level security;
alter table public.historical_lineups enable row level security;
alter table public.ingestion_runs enable row level security;

-- No anon/authenticated policies. Use only the server-side Supabase service role.
