-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0800 · leaderboards, seasons, world events, AI
-- Spec §5.7, §5.8, §13, §21, §23.1, §23.3.
-- ════════════════════════════════════════════════════════════════════════

-- ── Leaderboards (§13) ──────────────────────────────────────────────────

create table public.leaderboard_seasons (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('weekly', 'monthly', 'streak', 'guild_weekly')),
  starts_at   timestamptz not null,
  ends_at     timestamptz not null check (ends_at > starts_at),
  state       text not null default 'open' check (state in ('open', 'closing', 'closed')),
  prize_table jsonb not null default '{}',
  unique (kind, starts_at)
);

create table public.leaderboard_entries (
  season_id     uuid not null references public.leaderboard_seasons (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  score         bigint not null,
  rank          integer not null,
  prize_awarded bigint not null default 0,
  primary key (season_id, user_id)
);

-- The weekly board runs Monday 00:00 → Sunday 23:59:59 UTC (§13.1). Score is
-- earned activity only — Arena winnings can never buy a rank.
create or replace function public.week_start(p_at timestamptz default now())
returns timestamptz language sql stable set search_path = '' as $$
  select date_trunc('week', p_at at time zone 'UTC') at time zone 'UTC';
$$;

create materialized view public.weekly_scores as
  select l.user_id,
         sum(l.amount)::bigint as score,
         max(l.created_at)     as reached_at
    from public.ledger_entries l
   where l.amount > 0
     and l.reason in ('task_verified', 'task_bonus', 'streak_milestone', 'learn_completed', 'quiz_perfect', 'event_reward')
     and l.created_at >= public.week_start(now())
   group by l.user_id;
create unique index weekly_scores_user_idx on public.weekly_scores (user_id);

create or replace function public.refresh_weekly_scores()
returns void language plpgsql security definer set search_path = '' as $$
begin
  refresh materialized view concurrently public.weekly_scores;
end;
$$;

-- Public board: shadow-banned accounts are excluded for everyone but
-- themselves (§13.4). Ties go to whoever reached the score first (§13.1).
create or replace function public.get_weekly_leaderboard(p_limit integer default 50, p_offset integer default 0)
returns table (rank bigint, user_id uuid, username text, display_name text, avatar_url text, tier smallint, score bigint, is_viewer boolean)
language sql stable security definer set search_path = '' as $$
  with ranked as (
    select s.user_id, p.username::text as username, p.display_name, p.avatar_url, p.tier, s.score,
           rank() over (order by s.score desc, s.reached_at asc) as rank
      from public.weekly_scores s
      join public.profiles p on p.id = s.user_id
     where (not p.shadow_banned or p.id = auth.uid()) and p.deleted_at is null
  )
  select r.rank, r.user_id, r.username, r.display_name, r.avatar_url, r.tier, r.score, r.user_id = auth.uid()
    from ranked r
   order by r.rank
   limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0);
$$;

-- The viewer and their nearest neighbours — "the two competitors above you".
create or replace function public.get_my_weekly_window()
returns table (rank bigint, username text, display_name text, score bigint, is_viewer boolean)
language sql stable security definer set search_path = '' as $$
  with ranked as (
    select s.user_id, p.username::text as username, coalesce(p.display_name, p.username::text) as display_name, s.score,
           rank() over (order by s.score desc, s.reached_at asc) as rank
      from public.weekly_scores s
      join public.profiles p on p.id = s.user_id
     where (not p.shadow_banned or p.id = auth.uid()) and p.deleted_at is null
  ), me as (select rank from ranked where user_id = auth.uid())
  select r.rank, r.username, r.display_name, r.score, r.user_id = auth.uid()
    from ranked r, me
   where r.rank between me.rank - 2 and me.rank + 1
   order by r.rank;
$$;

-- ── Seasons and the pass (§23.1) ────────────────────────────────────────

create table public.seasons (
  id        uuid primary key default gen_random_uuid(),
  number    integer not null unique,
  name      text not null,
  starts_at timestamptz not null,
  ends_at   timestamptz not null check (ends_at > starts_at),
  theme     jsonb not null default '{}'
);

create table public.season_pass_tiers (
  season_id         uuid not null references public.seasons (id) on delete cascade,
  tier              smallint not null check (tier between 1 and 50),
  xp_required       integer not null,
  free_reward_id    uuid references public.reward_items (id),
  premium_reward_id uuid references public.reward_items (id),
  primary key (season_id, tier)
);

create table public.user_season_pass (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  season_id        uuid not null references public.seasons (id) on delete cascade,
  xp               integer not null default 0,
  tier             smallint not null default 0,
  premium_unlocked boolean not null default false,
  claimed          smallint[] not null default '{}',
  primary key (user_id, season_id)
);

-- ── World events (§23.3) ────────────────────────────────────────────────

create table public.world_events (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique,
  name         text not null,
  description  text not null,
  kind         text not null default 'collective' check (kind in ('collective', 'race', 'seasonal')),
  category     public.task_category,
  target       bigint not null check (target > 0),
  progress     bigint not null default 0,
  unit         text not null default 'actions',
  starts_at    timestamptz not null,
  ends_at      timestamptz not null check (ends_at > starts_at),
  rewards      jsonb not null default '{}',
  globe_marker jsonb    -- {lat, lon, label}
);

-- ── AI (§21) ────────────────────────────────────────────────────────────
-- Provider API keys are stored in Supabase Vault; only the secret's id is
-- kept here, and no client role can read this table at all (0900).

create table public.ai_providers (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique,
  base_url          text not null check (base_url ~ '^https?://'),
  api_key_secret_id uuid,
  enabled           boolean not null default true,
  priority          integer not null default 100,
  default_model     text,
  models            jsonb not null default '[]',
  headers           jsonb not null default '{}',
  rate_limit_rpm    integer,
  cost_per_1k_in    numeric(12,6) not null default 0,
  cost_per_1k_out   numeric(12,6) not null default 0,
  health_status     text not null default 'unknown' check (health_status in ('unknown', 'healthy', 'degraded', 'unhealthy')),
  consecutive_fails integer not null default 0,
  last_checked_at   timestamptz,
  created_at        timestamptz not null default now()
);

create table public.ai_routes (
  id                     uuid primary key default gen_random_uuid(),
  purpose                text not null unique check (purpose in ('chat', 'task_gen', 'task_verify', 'course_rec', 'duplicate_scan', 'moderation', 'embedding', 'summary')),
  provider_id            uuid references public.ai_providers (id) on delete set null,
  model                  text,
  temperature            numeric(3,2) not null default 0.7 check (temperature between 0 and 2),
  max_tokens             integer not null default 1024,
  system_prompt_override text,
  fallback_provider_id   uuid references public.ai_providers (id) on delete set null
);

create table public.ai_system_prompts (
  id         uuid primary key default gen_random_uuid(),
  purpose    text not null,
  version    integer not null,
  content    text not null,
  active     boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (purpose, version)
);

create table public.agent_memories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('preference', 'goal', 'constraint', 'fact', 'feedback')),
  content    text not null check (char_length(content) <= 500),
  importance smallint not null default 3 check (importance between 1 and 5),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index agent_memories_user_idx on public.agent_memories (user_id, created_at desc);

create table public.agent_conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  title      text,
  created_at timestamptz not null default now()
);

create table public.agent_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.agent_conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null check (role in ('user', 'assistant', 'tool', 'system')),
  content         text not null,
  tool_calls      jsonb,
  provider_id     uuid references public.ai_providers (id) on delete set null,
  model           text,
  tokens_in       integer,
  tokens_out      integer,
  cost            numeric(12,6),
  created_at      timestamptz not null default now()
);
create index agent_messages_conversation_idx on public.agent_messages (conversation_id, created_at);
create index agent_messages_user_idx         on public.agent_messages (user_id, created_at desc);

-- ── Public aggregates ───────────────────────────────────────────────────

-- The landing page counter (§9.2): real numbers, never fabricated.
create or replace function public.public_impact_stats()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'tasks_verified', (select count(*) from public.user_tasks where state = 'verified'),
    'co2_grams', (select coalesce(sum(t.co2_grams), 0) from public.user_tasks u join public.task_templates t on t.id = u.template_id where u.state = 'verified'),
    'active_users_7d', (select count(distinct user_id) from public.user_tasks where state = 'verified' and resolved_at > now() - interval '7 days')
  );
$$;
