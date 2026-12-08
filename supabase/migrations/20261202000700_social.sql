-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0700 · social graph, feed, Groves, messaging
-- Spec §5.6, §16, §17.
-- ════════════════════════════════════════════════════════════════════════

create table public.follows (
  follower_id  uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);
create index follows_following_idx on public.follows (following_id);

create table public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- Block is bidirectional and absolute (§17).
create or replace function public.is_blocked_between(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocks where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a));
$$;

create table public.posts (
  id            uuid primary key default gen_random_uuid(),
  author_id     uuid not null references public.profiles (id) on delete cascade,
  body          text check (char_length(body) <= 2000),
  media         jsonb not null default '[]',
  kind          text not null default 'update' check (kind in ('update', 'achievement', 'task_proof', 'milestone')),
  visibility    text not null default 'public' check (visibility in ('public', 'followers', 'private')),
  moderation    text not null default 'pending' check (moderation in ('pending', 'approved', 'rejected')),
  like_count    integer not null default 0,
  comment_count integer not null default 0,
  deleted_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index posts_author_idx  on public.posts (author_id, created_at desc);
create index posts_created_idx on public.posts (created_at desc) where deleted_at is null;

create table public.post_likes (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  author_id  uuid not null references public.profiles (id) on delete cascade,
  parent_id  uuid references public.comments (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 1000),
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index comments_post_idx on public.comments (post_id, created_at);

-- Groves (§16).
create table public.guilds (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name          text not null check (char_length(name) between 3 and 40),
  tagline       text check (char_length(tagline) <= 120),
  crest         jsonb not null default '{}',
  owner_id      uuid not null references public.profiles (id),
  member_limit  integer not null default 50 check (member_limit between 2 and 50),
  join_policy   text not null default 'open' check (join_policy in ('open', 'request', 'invite')),
  weekly_target bigint not null default 10000,
  total_points  bigint not null default 0,
  weekly_points bigint not null default 0,
  created_at    timestamptz not null default now()
);

create table public.guild_members (
  guild_id            uuid not null references public.guilds (id) on delete cascade,
  user_id             uuid not null references public.profiles (id) on delete cascade,
  role                text not null default 'member' check (role in ('owner', 'officer', 'member')),
  joined_at           timestamptz not null default now(),
  weekly_contribution bigint not null default 0,
  primary key (guild_id, user_id)
);
-- One Grove per person.
create unique index guild_members_one_guild on public.guild_members (user_id);

create table public.guild_join_requests (
  guild_id   uuid not null references public.guilds (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  message    text,
  created_at timestamptz not null default now(),
  primary key (guild_id, user_id)
);

-- Messaging (§17).
create table public.conversations (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('dm', 'group', 'guild')),
  title      text,
  guild_id   uuid references public.guilds (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null default 'member' check (role in ('owner', 'admin', 'member')),
  is_request      boolean not null default false,   -- DMs from strangers land in Requests
  last_read_at    timestamptz,
  muted           boolean not null default false,
  pinned          boolean not null default false,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index conversation_members_user_idx on public.conversation_members (user_id);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id       uuid not null references public.profiles (id) on delete cascade,
  body            text check (char_length(body) <= 4000),
  media           jsonb not null default '[]',
  reply_to        uuid references public.messages (id) on delete set null,
  reactions       jsonb not null default '{}',
  edited_at       timestamptz,
  deleted_at      timestamptz,
  created_at      timestamptz not null default now()
);
create index messages_conversation_idx on public.messages (conversation_id, created_at desc);

create or replace function public.is_conversation_member(p_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversation_members
                  where conversation_id = p_conversation and user_id = auth.uid());
$$;

-- Reports feed the moderation queue (§16, §22.7).
create table public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('profile', 'post', 'comment', 'message', 'guild')),
  target_id   uuid not null,
  reason      text not null check (char_length(reason) between 3 and 500),
  status      text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  handled_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
