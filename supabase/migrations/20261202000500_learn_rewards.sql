-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0500 · learn, rewards, inventory, loot boxes, achievements
-- Spec §5.4, §12, §14, §23.4–23.6.
-- ════════════════════════════════════════════════════════════════════════

-- ── Learn (§12) ─────────────────────────────────────────────────────────

create table public.courses (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9-]{3,80}$'),
  path          text not null,                -- Climate Foundations, Energy, Water, …
  title         text not null,
  summary       text not null,
  cover         jsonb not null default '{}',  -- generative cover parameters, rendered client-side
  category      public.task_category not null,
  level         text not null check (level in ('beginner', 'intermediate', 'advanced', 'expert')),
  duration_min  integer not null check (duration_min > 0),
  points_reward integer not null check (points_reward > 0),
  prerequisites uuid[] not null default '{}',
  status        text not null default 'published' check (status in ('draft', 'scheduled', 'published', 'retired')),
  publish_at    timestamptz,
  order_index   integer not null default 0,
  created_at    timestamptz not null default now()
);

create table public.lessons (
  id           uuid primary key default gen_random_uuid(),
  course_id    uuid not null references public.courses (id) on delete cascade,
  order_index  integer not null,
  title        text not null,
  body_mdx     text not null,
  media        jsonb not null default '[]',
  duration_min integer not null default 5,
  unique (course_id, order_index)
);

-- Questions are public; correct answers live server-side in quiz_keys.
create table public.quizzes (
  id        uuid primary key default gen_random_uuid(),
  course_id uuid references public.courses (id) on delete cascade,
  lesson_id uuid references public.lessons (id) on delete cascade,
  questions jsonb not null,           -- [{q, options:[…]}]
  pass_pct  smallint not null default 70 check (pass_pct between 1 and 100),
  check ((course_id is null) <> (lesson_id is null))
);

create table public.quiz_keys (
  quiz_id uuid primary key references public.quizzes (id) on delete cascade,
  answers smallint[] not null
);

create table public.user_course_progress (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  course_id    uuid not null references public.courses (id) on delete cascade,
  lesson_id    uuid references public.lessons (id) on delete cascade,
  state        text not null default 'in_progress' check (state in ('in_progress', 'completed')),
  score        smallint,
  completed_at timestamptz,
  updated_at   timestamptz not null default now(),
  unique nulls not distinct (user_id, course_id, lesson_id)
);

-- ── Rewards and inventory (§14) ─────────────────────────────────────────

create table public.reward_items (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text not null unique check (slug ~ '^[a-z0-9-]{3,80}$'),
  name                 text not null,
  description          text,
  type                 public.reward_type not null,
  rarity               public.rarity not null,
  price                integer check (price is null or price > 0),   -- null = not sold directly
  data                 jsonb not null default '{}',                   -- shader params, colours, animation curve
  supply               integer check (supply is null or supply > 0),  -- null = unlimited
  sold                 integer not null default 0,
  available_from       timestamptz,
  available_until      timestamptz,
  requires_tier        smallint not null default 0 check (requires_tier between 0 and 5),
  requires_achievement uuid,
  purchasable          boolean not null default true,
  created_at           timestamptz not null default now()
);
create index reward_items_type_idx on public.reward_items (type, rarity);

create table public.user_inventory (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  item_id      uuid not null references public.reward_items (id),
  acquired_via text not null check (acquired_via in ('purchase', 'loot_box', 'achievement', 'season_pass', 'leaderboard', 'craft', 'marketplace', 'grant', 'starter')),
  quantity     integer not null default 1 check (quantity >= 0),
  upgrade      smallint not null default 0 check (upgrade between 0 and 5),
  acquired_at  timestamptz not null default now(),
  unique (user_id, item_id)
);

-- Duplicates become shards of their rarity (§14.2, §23.4).
create table public.user_shards (
  user_id  uuid not null references public.profiles (id) on delete cascade,
  rarity   public.rarity not null,
  quantity integer not null default 0 check (quantity >= 0),
  primary key (user_id, rarity)
);

create table public.loot_box_tables (
  box_item_id uuid primary key references public.reward_items (id) on delete cascade,
  entries     jsonb not null   -- [{item_id, weight, rarity}], weights sum-normalised at read time
);

-- Provably fair, identical construction to the casino (§14.2, §20.1).
create table public.loot_box_openings (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  box_item_id      uuid not null references public.reward_items (id),
  seed_id          uuid,
  server_seed_hash text not null,
  client_seed      text not null,
  nonce            bigint not null,
  result_item_id   uuid not null references public.reward_items (id),
  duplicate        boolean not null default false,
  opened_at        timestamptz not null default now()
);
create index loot_box_openings_user_idx on public.loot_box_openings (user_id, opened_at desc);

-- Pity timers: an epic within 20, a legendary within 60 (§14.2).
create table public.user_pity (
  user_id         uuid not null references public.profiles (id) on delete cascade,
  box_item_id     uuid not null references public.reward_items (id) on delete cascade,
  since_epic      integer not null default 0,
  since_legendary integer not null default 0,
  primary key (user_id, box_item_id)
);

-- ── Achievements (§23.6) ────────────────────────────────────────────────

create table public.achievements (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique,
  name          text not null,
  description   text not null,
  category      text not null check (category in ('action', 'consistency', 'learning', 'social', 'arena', 'collection', 'hidden')),
  icon          text not null,
  tier          smallint not null default 1 check (tier between 1 and 5),
  criteria      jsonb not null,
  points_reward integer not null default 0,
  parent_id     uuid references public.achievements (id) on delete set null,  -- the achievement tree
  hidden        boolean not null default false
);

alter table public.reward_items
  add constraint reward_items_requires_achievement_fk
  foreign key (requires_achievement) references public.achievements (id) on delete set null;

create table public.user_achievements (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  achievement_id uuid not null references public.achievements (id) on delete cascade,
  progress       integer not null default 0,
  unlocked_at    timestamptz,
  primary key (user_id, achievement_id)
);
