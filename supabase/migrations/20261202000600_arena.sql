-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0600 · the Arena
-- Spec §5.5, §20. Outcome logic lives in lib/arena (pure, tested); these
-- tables hold the committed seeds and the complete record of every bet.
-- ════════════════════════════════════════════════════════════════════════

create table public.casino_games (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  name       text not null,
  enabled    boolean not null default true,
  min_bet    integer not null default 10 check (min_bet > 0),
  max_bet    integer not null default 1000 check (max_bet >= min_bet),
  house_edge numeric(5,4) not null default 0.0300 check (house_edge between 0 and 0.2),
  config     jsonb not null default '{}',
  sort_order integer not null default 0
);

-- One active pair per user (§20.1). The server seed itself lives in
-- fairness_seed_secrets, which no client role can read; this table only
-- ever exposes the commitment until the pair is rotated out.
create table public.fairness_seeds (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles (id) on delete cascade,
  server_seed_hash     text not null check (server_seed_hash ~ '^[0-9a-f]{64}$'),
  client_seed          text not null check (char_length(client_seed) between 1 and 64),
  nonce                bigint not null default 0 check (nonce >= 0),
  active               boolean not null default true,
  revealed_server_seed text,           -- populated only on rotation
  revealed_at          timestamptz,
  created_at           timestamptz not null default now()
);
create unique index fairness_seeds_one_active on public.fairness_seeds (user_id) where active;

create table public.fairness_seed_secrets (
  seed_id     uuid primary key references public.fairness_seeds (id) on delete cascade,
  server_seed text not null check (server_seed ~ '^[0-9a-f]{64}$')
);

create table public.casino_bets (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  game_id    uuid not null references public.casino_games (id),
  seed_id    uuid not null references public.fairness_seeds (id),
  nonce      bigint not null,
  stake      bigint not null check (stake > 0),
  params     jsonb not null default '{}',
  outcome    jsonb not null default '{}',
  payout     bigint not null default 0 check (payout >= 0),
  multiplier numeric(14,4) not null default 0,
  state      text not null default 'open' check (state in ('open', 'settled', 'voided')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (seed_id, nonce)
);
create index casino_bets_user_idx on public.casino_bets (user_id, created_at desc);
create index casino_bets_game_idx on public.casino_bets (game_id, created_at desc);

-- Synthetic eco-indices priced by the oracle (§20.3, §20.5).
create table public.markets (
  id            uuid primary key default gen_random_uuid(),
  symbol        text not null unique check (symbol ~ '^[A-Z0-9]{2,12}$'),
  name          text not null,
  kind          text not null default 'index' check (kind in ('index', 'event')),
  description   text,
  price         numeric(18,8) not null check (price > 0),
  prev_price    numeric(18,8),
  volatility    numeric(8,6) not null default 0.02,
  oracle_config jsonb not null default '{}',
  enabled       boolean not null default true,
  updated_at    timestamptz not null default now()
);

create table public.market_candles (
  market_id uuid not null references public.markets (id) on delete cascade,
  interval  text not null check (interval in ('1m', '5m', '15m', '1h', '4h', '1d')),
  ts        timestamptz not null,
  o numeric(18,8) not null,
  h numeric(18,8) not null,
  l numeric(18,8) not null,
  c numeric(18,8) not null,
  v numeric(24,8) not null default 0,
  primary key (market_id, interval, ts)
);

create table public.perp_positions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  market_id      uuid not null references public.markets (id),
  side           text not null check (side in ('long', 'short')),
  margin         bigint not null check (margin > 0),
  leverage       smallint not null check (leverage between 1 and 25),
  notional       bigint not null check (notional > 0),
  entry_price    numeric(18,8) not null,
  liq_price      numeric(18,8) not null,
  mark_price     numeric(18,8),
  realised_pnl   bigint not null default 0,
  unrealised_pnl bigint not null default 0,
  funding_paid   bigint not null default 0,
  fees_paid      bigint not null default 0,
  take_profit    numeric(18,8),
  stop_loss      numeric(18,8),
  state          text not null default 'open' check (state in ('open', 'closed', 'liquidated')),
  opened_at      timestamptz not null default now(),
  closed_at      timestamptz
);
create index perp_positions_sweep_idx on public.perp_positions (state, market_id);
create index perp_positions_user_idx  on public.perp_positions (user_id, opened_at desc);

-- Parimutuel pots (§20.4).
create table public.prediction_markets (
  id                uuid primary key default gen_random_uuid(),
  question          text not null,
  description       text,
  category          text not null default 'climate',
  outcomes          jsonb not null,   -- [{key, label}]
  rake              numeric(5,4) not null default 0.0300 check (rake between 0 and 0.2),
  closes_at         timestamptz not null,
  resolves_at       timestamptz,
  resolution_source text not null,    -- published before anyone can stake
  state             text not null default 'open' check (state in ('open', 'closed', 'resolved', 'voided')),
  winning_outcome   text,
  total_pool        bigint not null default 0,
  resolved_by       uuid references public.profiles (id) on delete set null,
  resolved_at       timestamptz,
  resolution_note   text,
  created_at        timestamptz not null default now(),
  check (resolves_at is null or resolves_at >= closes_at)
);

create table public.prediction_stakes (
  id         uuid primary key default gen_random_uuid(),
  market_id  uuid not null references public.prediction_markets (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  outcome    text not null,
  amount     bigint not null check (amount > 0),
  payout     bigint,
  created_at timestamptz not null default now()
);
create index prediction_stakes_market_idx on public.prediction_stakes (market_id, outcome);
create index prediction_stakes_user_idx   on public.prediction_stakes (user_id, created_at desc);
