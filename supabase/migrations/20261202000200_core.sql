-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0200 · identity, wallet, ledger, config, notifications
-- Spec §5.1, §5.2, §5.8, §6.
-- ════════════════════════════════════════════════════════════════════════

-- ── Identity (§5.1) ─────────────────────────────────────────────────────

create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  -- Lowercase is enforced on the text value: citext's own `~` operator is
  -- case-insensitive, so the CHECK casts to text first.
  username            extensions.citext not null unique
                      check (username::text ~ '^[a-z][a-z0-9_]{2,19}$'),
  display_name        text check (char_length(display_name) <= 40),
  avatar_url          text,
  bio                 text check (char_length(bio) <= 280),
  country             char(2),
  timezone            text not null default 'UTC',
  -- Coarse home location for the globe light (≈11 km precision, never exact).
  home_lat            numeric(4,1) check (home_lat between -90 and 90),
  home_lon            numeric(4,1) check (home_lon between -180 and 180),
  tier                smallint not null default 0 check (tier between 0 and 5),
  lifetime_points     bigint   not null default 0 check (lifetime_points >= 0),
  prestige            smallint not null default 0 check (prestige between 0 and 50),
  prestige_baseline   bigint   not null default 0,
  streak_current      integer  not null default 0 check (streak_current >= 0),
  streak_best         integer  not null default 0 check (streak_best >= 0),
  streak_freezes      smallint not null default 0 check (streak_freezes between 0 and 3),
  last_active_date    date,
  referred_by         uuid references public.profiles (id) on delete set null,
  referral_code       text not null unique check (referral_code ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
  interests           public.task_category[] not null default '{}',
  daily_goal          smallint not null default 3 check (daily_goal in (1, 3, 6)),
  equipped            jsonb not null default '{}',
  settings            jsonb not null default '{}',
  verified_at         timestamptz,
  age_confirmed_at    timestamptz,
  terms_accepted_at   timestamptz,
  onboarded_at        timestamptz,
  username_changed_at timestamptz,
  shadow_banned       boolean not null default false,
  banned_until        timestamptz,
  ban_reason          text,
  self_excluded_until timestamptz,
  deleted_at          timestamptz,
  created_at          timestamptz not null default now()
);
create index profiles_lifetime_idx on public.profiles (lifetime_points desc);
create index profiles_streak_idx   on public.profiles (streak_current desc);
create index profiles_referred_idx on public.profiles (referred_by) where referred_by is not null;

create table public.usernames_reserved (
  username   extensions.citext primary key,
  reason     text,
  created_at timestamptz not null default now()
);

-- ── Wallet and ledger (§5.2) ────────────────────────────────────────────
-- Two signed columns describe every movement:
--   amount        change in total holdings (balance + locked)
--   locked_delta  change in the locked portion
-- so the spendable change is amount − locked_delta. Invariants, checked
-- nightly by reconcile_ledger():
--   Σ amount       = wallets.balance + wallets.locked
--   Σ locked_delta = wallets.locked

create table public.wallets (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  balance    bigint not null default 0 check (balance >= 0),
  locked     bigint not null default 0 check (locked >= 0),
  version    bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table public.ledger_entries (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  amount          bigint not null,
  locked_delta    bigint not null default 0,
  balance_after   bigint not null,
  locked_after    bigint not null,
  reason          public.ledger_reason not null,
  ref_type        text,
  ref_id          uuid,
  idempotency_key text unique,
  metadata        jsonb not null default '{}',
  created_at      timestamptz not null default now()
);
create index ledger_user_created_idx   on public.ledger_entries (user_id, created_at desc);
create index ledger_reason_created_idx on public.ledger_entries (reason, created_at desc);
create index ledger_ref_idx            on public.ledger_entries (ref_type, ref_id) where ref_id is not null;

-- Referral held until the referee's first verified task (§10.5).
create table public.pending_referrals (
  referee_id  uuid primary key references public.profiles (id) on delete cascade,
  referrer_id uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  paid_at     timestamptz,
  check (referee_id <> referrer_id)
);
create index pending_referrals_referrer_idx on public.pending_referrals (referrer_id);

-- Seven-day escalating login calendar (§7.1).
create table public.daily_logins (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  day        date not null,
  streak_day smallint not null check (streak_day between 1 and 7),
  amount     integer not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- ── Notifications ───────────────────────────────────────────────────────

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('task', 'streak', 'leaderboard', 'social', 'system', 'arena', 'reward', 'event')),
  title      text not null,
  body       text,
  data       jsonb not null default '{}',
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx   on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- ── Configuration and audit (§5.8, §7.4, §22) ───────────────────────────

create table public.app_config (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_by  uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);

-- Every change to an economy constant is versioned and reversible (§22.4).
create table public.app_config_history (
  id         bigint generated always as identity primary key,
  key        text not null,
  old_value  jsonb,
  new_value  jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create table public.feature_flags (
  key         text primary key,
  enabled     boolean not null default false,
  rollout_pct smallint not null default 100 check (rollout_pct between 0 and 100),
  payload     jsonb not null default '{}',
  updated_by  uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);

create table public.admin_audit_log (
  id          bigint generated always as identity primary key,
  admin_id    uuid,
  action      text not null,
  target_type text,
  target_id   text,
  before      jsonb,
  after       jsonb,
  ip          inet,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index admin_audit_created_idx on public.admin_audit_log (created_at desc);
create index admin_audit_admin_idx   on public.admin_audit_log (admin_id, created_at desc);

-- Nightly integrity run results (§5.2).
create table public.ledger_reconciliation_runs (
  id          bigint generated always as identity primary key,
  ran_at      timestamptz not null default now(),
  accounts    integer not null,
  mismatches  integer not null,
  details     jsonb not null default '[]'
);
