-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1700 · social: feed, Groves, messages, duels, world events
-- Spec §16, §17, §23.2, §23.3, §8, §6, §25.
--
-- Everything a person writes on the social surfaces goes through the
-- SECURITY DEFINER functions below, which add what RLS alone cannot:
-- tier-scaled rate limits, blocks that hold in both directions, the
-- message-request rule, one-level comment threads, and moderation before
-- a post is visible to anyone else. So this migration first withdraws the
-- direct INSERT/UPDATE grants 1000 gave clients on posts, comments, likes,
-- messages, join requests and reports. Reads keep their RLS policies.
--
-- New tables: post_reactions, duels. New columns: world_events.completed_at
-- and world_events.settled_at. Callable RPCs are granted to `authenticated`
-- at the end; internal helpers, triggers and jobs are revoked from clients.
-- Ledger writes go only through credit_user / lock_funds / release_funds.
-- ════════════════════════════════════════════════════════════════════════

-- ── Direct writes withdrawn (reads unchanged) ───────────────────────────
-- Revoking a table privilege also revokes the column grants made in 1000.
revoke insert, update on public.posts    from authenticated;
revoke insert, update on public.comments from authenticated;
revoke insert, update on public.messages from authenticated;
revoke insert, delete on public.post_likes from authenticated;
revoke insert on public.guild_join_requests from authenticated;
revoke insert on public.reports from authenticated;
-- last_read_at is stamped by mark_conversation_read() with the server clock,
-- so read receipts can't be forged. muted and pinned stay client-writable.
revoke update (last_read_at) on public.conversation_members from authenticated;

-- ── Post authorship ─────────────────────────────────────────────────────
-- Replaces the 1100 trigger. Only definer functions insert posts now:
-- create_post() always inserts as 'pending', and milestone posts are written
-- by the system for their author (flagged with ecospark.system_post), so the
-- trigger no longer decides moderation and no longer overwrites a system
-- post's author with whoever happened to trigger it.
create or replace function public.posts_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('ecospark.system_post', true), '') <> 'on' and auth.uid() is not null then
    new.author_id := auth.uid();
  end if;
  if new.author_id is null then
    raise exception 'author_required' using errcode = '23502';
  end if;
  return new;
end;
$$;

-- ── New tables ──────────────────────────────────────────────────────────

-- Reactions sit beside likes (§16): a small fixed set, one of each per person.
create table public.post_reactions (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  reaction   text not null check (reaction in ('sprout', 'fire', 'clap', 'drop', 'globe')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, reaction)
);
create index post_reactions_user_idx on public.post_reactions (user_id);

-- Duels (§23.2): one-versus-one category contests on verified task points.
-- opponent_id null = an open challenge in the lobby. Stakes are locked with
-- lock_funds() and settled with release_funds() + credit_user().
create table public.duels (
  id               uuid primary key default gen_random_uuid(),
  challenger_id    uuid not null references public.profiles (id) on delete cascade,
  opponent_id      uuid references public.profiles (id) on delete cascade,
  category         public.task_category,
  duration_hours   integer not null default 168 check (duration_hours in (24, 72, 168)),
  stake            bigint not null default 0 check (stake >= 0),
  rake_bps         integer not null default 500 check (rake_bps between 0 and 2000),
  state            text not null default 'pending'
                   check (state in ('pending', 'active', 'settled', 'declined', 'cancelled', 'expired')),
  message          text check (char_length(message) <= 140),
  starts_at        timestamptz,
  ends_at          timestamptz,
  challenger_score bigint not null default 0,
  opponent_score   bigint not null default 0,
  winner_id        uuid references public.profiles (id) on delete set null,
  payout           bigint not null default 0,
  created_at       timestamptz not null default now(),
  responded_at     timestamptz,
  settled_at       timestamptz,
  check (opponent_id is null or opponent_id <> challenger_id),
  check (state <> 'active' or (starts_at is not null and ends_at is not null and opponent_id is not null))
);
create index duels_challenger_idx on public.duels (challenger_id, created_at desc);
create index duels_opponent_idx   on public.duels (opponent_id, created_at desc);
create index duels_open_idx       on public.duels (created_at desc) where state = 'pending' and opponent_id is null;
create index duels_due_idx        on public.duels (ends_at) where state = 'active';

-- New tables inherit Supabase's default ALL grant: start from nothing.
alter table public.post_reactions enable row level security;
alter table public.duels enable row level security;
revoke all on public.post_reactions, public.duels from anon, authenticated;
grant select on public.post_reactions to anon, authenticated;
grant select on public.duels to authenticated;
-- The subquery runs under the posts policy, so reactions on posts you
-- can't see stay invisible too.
create policy post_reactions_read on public.post_reactions for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy duels_read on public.duels for select to authenticated using (
  challenger_id = (select auth.uid())
  or opponent_id = (select auth.uid())
  or (opponent_id is null and state = 'pending' and not public.is_blocked_between(challenger_id, (select auth.uid())))
);

-- World events: when the target fell (for the early bonus) and when paid.
alter table public.world_events add column if not exists completed_at timestamptz;
alter table public.world_events add column if not exists settled_at timestamptz;

-- ── Config (every constant tunable without a deploy, §7.4) ──────────────
insert into public.app_config (key, value, description) values
  ('social_limits',
   '{"post":[3,6,10,15,20,30],"comment":[15,30,50,80,120,160],"message_minute":[6,10,15,20,30,40],"message_day":[150,400,800,1500,3000,5000],"new_dm_day":[5,15,30,50,80,120],"report_hour":[10,20,20,30,30,40]}',
   'Tier-scaled social rate limits, Seedling to Old Growth (§17, §25). Mirrors lib/social/limits.ts'),
  ('duel_rake', '0.05', 'Share of a duel pot destroyed as rake (§23.2)'),
  ('duel_max_stake_by_tier', '[0,500,2000,5000,10000,25000]', 'Largest duel stake per tier; Seedlings duel for bragging rights (§23.2)')
on conflict (key) do nothing;

-- ── Helpers ─────────────────────────────────────────────────────────────

-- Per-tier limit; app_config overrides the compiled-in table.
create or replace function public.social_limit(p_kind text, p_tier smallint)
returns integer language sql stable set search_path = '' as $$
  select coalesce(
    (public.cfg_json('social_limits', '{}'::jsonb) -> p_kind ->> least(greatest(coalesce(p_tier, 0), 0), 5)::integer)::integer,
    ('{"post":[3,6,10,15,20,30],"comment":[15,30,50,80,120,160],"message_minute":[6,10,15,20,30,40],"message_day":[150,400,800,1500,3000,5000],"new_dm_day":[5,15,30,50,80,120],"report_hour":[10,20,20,30,30,40]}'::jsonb
       -> p_kind ->> least(greatest(coalesce(p_tier, 0), 0), 5)::integer)::integer,
    0);
$$;

-- The signed-in caller's row, refusing anonymous, deleted and banned accounts.
create or replace function public.social_actor()
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare
  p public.profiles;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select * into p from public.profiles where id = auth.uid();
  if not found or p.deleted_at is not null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p.banned_until is not null and p.banned_until > now() then
    raise exception 'account_restricted' using errcode = '42501';
  end if;
  return p;
end;
$$;

-- Public identity only — the same columns anyone can read on profiles.
create or replace function public.social_person(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'id', p.id,
           'username', p.username::text,
           'display_name', coalesce(nullif(trim(p.display_name), ''), p.username::text),
           'avatar_url', p.avatar_url,
           'tier', p.tier)
    from public.profiles p where p.id = p_id;
$$;

-- The posts_read policy, plus what a definer function must add itself:
-- shadow-banned, banned and deleted authors are visible only to themselves.
create or replace function public.can_view_post(p_viewer uuid, p_post uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.posts p join public.profiles a on a.id = p.author_id
     where p.id = p_post
       and (
         (p_viewer is not null and p.author_id = p_viewer and p.deleted_at is null)
         or (p.deleted_at is null and p.moderation = 'approved'
             and a.deleted_at is null and not a.shadow_banned
             and (a.banned_until is null or a.banned_until <= now())
             and (p_viewer is null or not public.is_blocked_between(p.author_id, p_viewer))
             and (p.visibility = 'public'
                  or (p.visibility = 'followers' and p_viewer is not null
                      and exists (select 1 from public.follows f where f.follower_id = p_viewer and f.following_id = p.author_id))))
       )
  );
$$;

-- Time-decayed engagement (§16). Mirrors feedScore() in lib/social/ranking.ts:
--   (1 + likes + 2·comments + 0.5·reactions) × (1.25 if followed) ÷ (age_h + 2)^1.5
create or replace function public.feed_score(p_likes bigint, p_comments bigint, p_reactions bigint, p_age_hours numeric, p_followed boolean)
returns numeric language sql immutable parallel safe set search_path = '' as $$
  select round(
    ((1 + greatest(coalesce(p_likes, 0), 0) + 2 * greatest(coalesce(p_comments, 0), 0) + 0.5 * greatest(coalesce(p_reactions, 0), 0))
      * (case when p_followed then 1.25 else 1 end)
      / power(greatest(coalesce(p_age_hours, 0), 0) + 2, 1.5))::numeric, 6);
$$;

-- @mentions → notifications. The pattern mirrors parseMentions() in
-- lib/social/mentions.ts: "@name" not glued to a word, address or dot.
create or replace function public.notify_mentions(p_author uuid, p_text text, p_href text, p_what text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_author text;
  v_target uuid;
  v_count integer := 0;
begin
  if p_text is null or position('@' in p_text) = 0 then return 0; end if;
  select coalesce(nullif(trim(display_name), ''), username::text) into v_author from public.profiles where id = p_author;
  for v_name in
    select distinct lower(m[1])
      from regexp_matches(p_text, '(?:^|[^a-zA-Z0-9_@.])@([a-zA-Z][a-zA-Z0-9_]{2,19})(?![a-zA-Z0-9_])', 'g') as m
     limit 10
  loop
    select id into v_target from public.profiles
     where username operator(extensions.=) v_name::extensions.citext and deleted_at is null;
    if v_target is null or v_target = p_author or public.is_blocked_between(v_target, p_author) then continue; end if;
    insert into public.notifications (user_id, kind, title, body, data)
    values (v_target, 'social', v_author || ' mentioned you', left(p_text, 140), jsonb_build_object('href', p_href, 'what', p_what));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ── Posts (§16) ─────────────────────────────────────────────────────────

-- Rate-limited, always inserted as 'pending': nobody else sees it until
-- moderate_post() approves it. A proof share is built on the server from the
-- caller's own verified task; the client sends only the task id.
create or replace function public.create_post(p_body text, p_visibility text default 'public', p_task uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_vis text := coalesce(p_visibility, 'public');
  v_media jsonb := '[]'::jsonb;
  v_kind text := 'update';
  v_recent integer;
  v_id uuid;
  t record;
begin
  if v_vis not in ('public', 'followers', 'private') then raise exception 'invalid_visibility' using errcode = '22023'; end if;
  if v_body is not null and char_length(v_body) > 2000 then raise exception 'post_too_long' using errcode = '22023'; end if;
  if v_body is not null and regexp_replace(v_body, E'[\\n\\r\\t]', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'invalid_characters' using errcode = '22023';
  end if;

  if p_task is not null then
    select u.id, u.points_awarded, tt.title, tt.category, tt.co2_grams into t
      from public.user_tasks u join public.task_templates tt on tt.id = u.template_id
     where u.id = p_task and u.user_id = me.id and u.state = 'verified';
    if not found then raise exception 'proof_not_found' using errcode = 'P0002'; end if;
    if exists (select 1 from public.posts where author_id = me.id and deleted_at is null
                 and media @> jsonb_build_array(jsonb_build_object('task_id', t.id))) then
      raise exception 'proof_already_shared' using errcode = 'P0001';
    end if;
    v_kind := 'task_proof';
    v_media := jsonb_build_array(jsonb_build_object(
      'type', 'task_proof', 'task_id', t.id, 'title', t.title, 'category', t.category,
      'spark', coalesce(t.points_awarded, 0), 'co2_grams', coalesce(t.co2_grams, 0)));
  end if;
  if v_body is null and p_task is null then raise exception 'post_empty' using errcode = '22023'; end if;

  -- §25: content rate limits scale with tier.
  select count(*) into v_recent from public.posts
   where author_id = me.id and kind in ('update', 'task_proof') and created_at > now() - interval '1 hour';
  if v_recent >= public.social_limit('post', me.tier) then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  -- The same words twice in ten minutes is a double submit, not a new post.
  if v_body is not null and exists (select 1 from public.posts where author_id = me.id and deleted_at is null
                                      and body = v_body and created_at > now() - interval '10 minutes') then
    raise exception 'duplicate_post' using errcode = 'P0001';
  end if;

  insert into public.posts (author_id, body, media, kind, visibility, moderation)
  values (me.id, v_body, v_media, v_kind, v_vis, 'pending')
  returning id into v_id;
  return v_id;
end;
$$;

-- The moderation verdict (§16): the server's moderation pass through the
-- service role, or a moderator from the admin queue. 'review' leaves the
-- post pending for a human. Every verdict other than allow is audited.
create or replace function public.moderate_post(p_post uuid, p_verdict text, p_reasons text[] default '{}')
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_before text;
  v_state text;
  v_author uuid;
  v_body text;
begin
  if not (public.is_admin('moderator') or coalesce(auth.jwt() ->> 'role', '') = 'service_role') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_verdict is null or p_verdict not in ('allow', 'review', 'block') then
    raise exception 'invalid_verdict' using errcode = '22023';
  end if;
  select moderation, author_id, body into v_before, v_author, v_body
    from public.posts where id = p_post and deleted_at is null for update;
  if not found then raise exception 'post_not_found' using errcode = 'P0002'; end if;
  v_state := case p_verdict when 'allow' then 'approved' when 'block' then 'rejected' else 'pending' end;
  update public.posts set moderation = v_state where id = p_post;
  if p_verdict <> 'allow' then
    insert into public.admin_audit_log (admin_id, action, target_type, target_id, before, after)
    values (auth.uid(), 'post.moderate', 'post', p_post::text, jsonb_build_object('moderation', v_before),
            jsonb_build_object('moderation', v_state, 'verdict', p_verdict, 'reasons', to_jsonb(coalesce(p_reasons, '{}'::text[]))));
  end if;
  if v_state = 'approved' and v_before <> 'approved' then
    perform public.notify_mentions(v_author, v_body, '/community?post=' || p_post::text, 'post');
  end if;
  return v_state;
end;
$$;

create or replace function public.delete_post(p_post uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  update public.posts set deleted_at = now() where id = p_post and author_id = me.id and deleted_at is null;
  if not found then raise exception 'post_not_found' using errcode = 'P0002'; end if;
end;
$$;

create or replace function public.toggle_like(p_post uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_liked boolean;
begin
  if not public.can_view_post(me.id, p_post) then raise exception 'post_not_found' using errcode = 'P0002'; end if;
  delete from public.post_likes where post_id = p_post and user_id = me.id;
  if found then
    v_liked := false;
  else
    insert into public.post_likes (post_id, user_id) values (p_post, me.id) on conflict do nothing;
    v_liked := true;
  end if;
  return jsonb_build_object('liked', v_liked, 'like_count', (select like_count from public.posts where id = p_post));
end;
$$;

create or replace function public.react_post(p_post uuid, p_reaction text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  if p_reaction is null or p_reaction not in ('sprout', 'fire', 'clap', 'drop', 'globe') then
    raise exception 'invalid_reaction' using errcode = '22023';
  end if;
  if not public.can_view_post(me.id, p_post) then raise exception 'post_not_found' using errcode = 'P0002'; end if;
  delete from public.post_reactions where post_id = p_post and user_id = me.id and reaction = p_reaction;
  if not found then
    insert into public.post_reactions (post_id, user_id, reaction) values (p_post, me.id, p_reaction) on conflict do nothing;
  end if;
  return jsonb_build_object(
    'reactions', (select coalesce(jsonb_object_agg(x.reaction, x.n), '{}'::jsonb)
                    from (select reaction, count(*) as n from public.post_reactions where post_id = p_post group by reaction) x),
    'mine', (select coalesce(jsonb_agg(reaction order by reaction), '[]'::jsonb)
               from public.post_reactions where post_id = p_post and user_id = me.id));
end;
$$;

-- ── Comments: one level of replies (§16) ────────────────────────────────
-- A reply to a reply attaches to the top-level comment, so threads never
-- nest deeper than one level; the person replied to is still notified.
create or replace function public.add_comment(p_post uuid, p_body text, p_parent uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_body text := btrim(coalesce(p_body, ''));
  v_parent uuid;
  v_parent_author uuid;
  v_post public.posts;
  v_recent integer;
  v_name text;
  c public.comments;
begin
  if char_length(v_body) < 1 then raise exception 'comment_empty' using errcode = '22023'; end if;
  if char_length(v_body) > 1000 then raise exception 'comment_too_long' using errcode = '22023'; end if;
  if not public.can_view_post(me.id, p_post) then raise exception 'post_not_found' using errcode = 'P0002'; end if;
  select * into v_post from public.posts where id = p_post;
  if v_post.moderation <> 'approved' then raise exception 'post_not_open' using errcode = 'P0001'; end if;
  if p_parent is not null then
    select coalesce(cm.parent_id, cm.id), cm.author_id into v_parent, v_parent_author
      from public.comments cm where cm.id = p_parent and cm.post_id = p_post and cm.deleted_at is null;
    if not found then raise exception 'comment_not_found' using errcode = 'P0002'; end if;
  end if;
  select count(*) into v_recent from public.comments where author_id = me.id and created_at > now() - interval '1 hour';
  if v_recent >= public.social_limit('comment', me.tier) then raise exception 'rate_limited' using errcode = 'P0001'; end if;

  insert into public.comments (post_id, author_id, parent_id, body) values (p_post, me.id, v_parent, v_body) returning * into c;

  v_name := coalesce(nullif(trim(me.display_name), ''), me.username::text);
  if v_post.author_id <> me.id and not public.is_blocked_between(v_post.author_id, me.id) then
    insert into public.notifications (user_id, kind, title, body, data)
    values (v_post.author_id, 'social', v_name || ' commented on your post', left(v_body, 140),
            jsonb_build_object('href', '/community?post=' || p_post::text));
  end if;
  if v_parent_author is not null and v_parent_author <> me.id and v_parent_author <> v_post.author_id
     and not public.is_blocked_between(v_parent_author, me.id) then
    insert into public.notifications (user_id, kind, title, body, data)
    values (v_parent_author, 'social', v_name || ' replied to your comment', left(v_body, 140),
            jsonb_build_object('href', '/community?post=' || p_post::text));
  end if;
  perform public.notify_mentions(me.id, v_body, '/community?post=' || p_post::text, 'comment');

  return jsonb_build_object('id', c.id, 'post_id', c.post_id, 'parent_id', c.parent_id, 'body', c.body,
                            'created_at', c.created_at, 'author', public.social_person(me.id));
end;
$$;

-- The comment's author or the post's author may remove it; its replies go too.
create or replace function public.delete_comment(p_comment uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_post uuid;
  v_replies integer;
begin
  update public.comments cm set deleted_at = now()
   where cm.id = p_comment and cm.deleted_at is null
     and (cm.author_id = me.id or exists (select 1 from public.posts p where p.id = cm.post_id and p.author_id = me.id))
  returning cm.post_id into v_post;
  if not found then raise exception 'comment_not_found' using errcode = 'P0002'; end if;
  update public.comments set deleted_at = now() where parent_id = p_comment and deleted_at is null;
  get diagnostics v_replies = row_count;
  update public.posts set comment_count = greatest(comment_count - 1 - v_replies, 0) where id = v_post;
end;
$$;

-- ── Reports and blocks (§16, §17) ───────────────────────────────────────

create or replace function public.report_content(p_target_type text, p_target uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_visible boolean;
  v_recent integer;
  v_id uuid;
begin
  if p_target_type is null or p_target_type not in ('profile', 'post', 'comment', 'message', 'guild') then
    raise exception 'invalid_target' using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 500 then raise exception 'report_reason_invalid' using errcode = '22023'; end if;
  if p_target_type = 'profile' and p_target = me.id then raise exception 'cannot_report_self' using errcode = 'P0001'; end if;
  v_visible := case p_target_type
    when 'post' then public.can_view_post(me.id, p_target)
    when 'comment' then exists (select 1 from public.comments cm where cm.id = p_target and public.can_view_post(me.id, cm.post_id))
    when 'message' then exists (select 1 from public.messages m join public.conversation_members cmb
                                  on cmb.conversation_id = m.conversation_id and cmb.user_id = me.id where m.id = p_target)
    when 'profile' then exists (select 1 from public.profiles where id = p_target)
    else exists (select 1 from public.guilds where id = p_target)
  end;
  if not v_visible then raise exception 'target_not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.reports where reporter_id = me.id and target_type = p_target_type
               and target_id = p_target and status = 'open') then
    raise exception 'already_reported' using errcode = 'P0001';
  end if;
  select count(*) into v_recent from public.reports where reporter_id = me.id and created_at > now() - interval '1 hour';
  if v_recent >= public.social_limit('report_hour', me.tier) then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  insert into public.reports (reporter_id, target_type, target_id, reason)
  values (me.id, p_target_type, p_target, v_reason) returning id into v_id;
  return v_id;
end;
$$;

-- Block is bidirectional and absolute (§17): follows both ways are removed,
-- pending duels between the two are called off with stakes refunded, and
-- every read and write path checks is_blocked_between() from here on.
create or replace function public.block_user(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  d record;
begin
  if p_user is null or p_user = me.id then raise exception 'cannot_block_self' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'profile_not_found' using errcode = 'P0002'; end if;
  insert into public.blocks (blocker_id, blocked_id) values (me.id, p_user) on conflict do nothing;
  delete from public.follows
   where (follower_id = me.id and following_id = p_user) or (follower_id = p_user and following_id = me.id);
  for d in select id from public.duels
            where state = 'pending'
              and ((challenger_id = me.id and opponent_id = p_user) or (challenger_id = p_user and opponent_id = me.id))
  loop
    perform public.duel_close_pending(d.id, 'cancelled');
  end loop;
end;
$$;

create or replace function public.unblock_user(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  delete from public.blocks where blocker_id = me.id and blocked_id = p_user;
end;
$$;

create or replace function public.get_my_blocks()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.social_person(b.blocked_id) || jsonb_build_object('blocked_at', b.created_at)
                            order by b.created_at desc), '[]'::jsonb)
    from public.blocks b where b.blocker_id = auth.uid();
$$;

-- ── Milestone posts (§16: auto-generated, each opt-out) ─────────────────

-- Opt-outs live in profiles.settings.social.autoPosts; update_my_settings()
-- doesn't know that key, so it has its own validated writer.
create or replace function public.set_auto_post_prefs(p_prefs jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  k text;
  v jsonb;
  v_settings jsonb;
begin
  if p_prefs is null or jsonb_typeof(p_prefs) <> 'object' or p_prefs = '{}'::jsonb then
    raise exception 'invalid_setting:autoPosts' using errcode = '22023';
  end if;
  for k, v in select e.key, e.value from jsonb_each(p_prefs) e loop
    if k not in ('achievement', 'tier', 'streak', 'leaderboard') or jsonb_typeof(v) <> 'boolean' then
      raise exception 'invalid_setting:autoPosts.%', k using errcode = '22023';
    end if;
  end loop;
  update public.profiles
     set settings = public.jsonb_deep_merge(coalesce(settings, '{}'::jsonb), jsonb_build_object('social', jsonb_build_object('autoPosts', p_prefs)))
   where id = me.id
  returning settings into v_settings;
  return coalesce(v_settings #> '{social,autoPosts}', '{}'::jsonb);
end;
$$;

-- Written by the system for its author: approved, public to the same
-- audience as the profile, skipped when the author opted out.
create or replace function public.create_milestone_post(p_user uuid, p_type text, p_body text, p_meta jsonb default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_settings jsonb;
  v_vis text;
  v_id uuid;
begin
  if p_type is null or p_type not in ('achievement', 'tier', 'streak', 'leaderboard') then return null; end if;
  select settings into v_settings from public.profiles where id = p_user and deleted_at is null;
  if not found then return null; end if;
  if v_settings #> array['social', 'autoPosts', p_type] = 'false'::jsonb then return null; end if;
  v_vis := coalesce(v_settings #>> '{privacy,visibility}', 'public');
  if v_vis not in ('public', 'followers', 'private') then v_vis := 'public'; end if;
  perform set_config('ecospark.system_post', 'on', true);
  insert into public.posts (author_id, body, media, kind, visibility, moderation)
  values (p_user, left(p_body, 2000),
          jsonb_build_array(jsonb_build_object('type', 'milestone', 'milestone', p_type) || coalesce(p_meta, '{}'::jsonb)),
          case when p_type = 'achievement' then 'achievement' else 'milestone' end, v_vis, 'approved')
  returning id into v_id;
  perform set_config('ecospark.system_post', '', true);
  return v_id;
end;
$$;

-- Triggers never let a milestone post break the write that caused it.
create or replace function public.social_tier_milestone()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_names text[] := array['Seedling', 'Sapling', 'Grove', 'Canopy', 'Heartwood', 'Old Growth'];
begin
  begin
    perform public.create_milestone_post(new.id, 'tier', format('Reached %s tier.', v_names[new.tier + 1]),
                                         jsonb_build_object('label', v_names[new.tier + 1], 'tier', new.tier));
  exception when others then
    raise warning 'milestone post skipped: %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger social_tier_milestone after update of tier on public.profiles
  for each row when (new.tier > old.tier) execute function public.social_tier_milestone();

create or replace function public.social_achievement_milestone()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a record;
begin
  begin
    select name, slug, icon, tier into a from public.achievements where id = new.achievement_id;
    if found then
      perform public.create_milestone_post(new.user_id, 'achievement', format('Unlocked %s.', a.name),
                                           jsonb_build_object('label', a.name, 'slug', a.slug, 'icon', a.icon, 'tier', a.tier));
    end if;
  exception when others then
    raise warning 'milestone post skipped: %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger social_achievement_unlocked after insert on public.user_achievements
  for each row when (new.unlocked_at is not null) execute function public.social_achievement_milestone();
create trigger social_achievement_unlocked_later after update of unlocked_at on public.user_achievements
  for each row when (old.unlocked_at is null and new.unlocked_at is not null) execute function public.social_achievement_milestone();

create or replace function public.social_ledger_milestone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.reason = 'streak_milestone' and new.metadata ? 'days' then
      perform public.create_milestone_post(new.user_id, 'streak', format('Reached a %s-day streak.', (new.metadata ->> 'days')::integer),
                                           jsonb_build_object('label', format('%s-day streak', (new.metadata ->> 'days')::integer),
                                                              'days', (new.metadata ->> 'days')::integer));
    elsif new.reason = 'leaderboard_prize' and new.metadata ? 'rank' then
      perform public.create_milestone_post(new.user_id, 'leaderboard', format('Finished #%s on the weekly board.', (new.metadata ->> 'rank')::integer),
                                           jsonb_build_object('label', format('#%s this week', (new.metadata ->> 'rank')::integer),
                                                              'rank', (new.metadata ->> 'rank')::integer, 'spark', new.amount));
    end if;
  exception when others then
    raise warning 'milestone post skipped: %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger social_ledger_milestone after insert on public.ledger_entries
  for each row when (new.reason in ('streak_milestone', 'leaderboard_prize') and new.amount > 0)
  execute function public.social_ledger_milestone();

-- ── Feed reads ──────────────────────────────────────────────────────────
-- Global: every post the caller may see. Following: people they follow,
-- plus their own. Both ranked by feed_score(); a caller's own pending post
-- is included so they can see it waiting for review. Two newest top-level
-- comments ride along as a preview; the full thread is get_post_comments().
create or replace function public.get_feed(p_scope text default 'global', p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 500);
  v_out jsonb;
begin
  if p_scope is null or p_scope not in ('global', 'following') then raise exception 'invalid_scope' using errcode = '22023'; end if;
  if p_scope = 'following' and v_uid is null then return '[]'::jsonb; end if;

  with base as (
    select p.id, p.author_id, p.body, p.media, p.kind, p.visibility, p.moderation, p.like_count, p.comment_count, p.created_at,
           (v_uid is not null and exists (select 1 from public.follows f where f.follower_id = v_uid and f.following_id = p.author_id)) as followed,
           (select count(*) from public.post_reactions r where r.post_id = p.id) as reaction_n
      from public.posts p
      join public.profiles a on a.id = p.author_id
     where p.deleted_at is null
       and p.created_at > now() - interval '30 days'
       and a.deleted_at is null
       and ((v_uid is not null and p.author_id = v_uid)
            or (p.moderation = 'approved' and not a.shadow_banned
                and (a.banned_until is null or a.banned_until <= now())
                and (v_uid is null or not public.is_blocked_between(p.author_id, v_uid))
                and (p.visibility = 'public'
                     or (p.visibility = 'followers' and v_uid is not null
                         and exists (select 1 from public.follows f where f.follower_id = v_uid and f.following_id = p.author_id)))))
  ), scoped as (
    select b.*,
           public.feed_score(b.like_count, b.comment_count, b.reaction_n,
                             (extract(epoch from (now() - b.created_at)) / 3600.0)::numeric, b.followed and p_scope = 'global') as score
      from base b
     where p_scope = 'global' or b.followed or b.author_id = v_uid
  ), page as (
    select * from scoped order by score desc, created_at desc limit v_limit offset v_offset
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id,
           'author', public.social_person(s.author_id),
           'kind', s.kind,
           'body', s.body,
           'media', s.media,
           'visibility', s.visibility,
           'moderation', s.moderation,
           'created_at', s.created_at,
           'like_count', s.like_count,
           'comment_count', s.comment_count,
           'score', s.score,
           'followed', s.followed,
           'liked', (v_uid is not null and exists (select 1 from public.post_likes l where l.post_id = s.id and l.user_id = v_uid)),
           'reactions', (select coalesce(jsonb_object_agg(x.reaction, x.n), '{}'::jsonb)
                           from (select reaction, count(*) as n from public.post_reactions where post_id = s.id group by reaction) x),
           'my_reactions', (select coalesce(jsonb_agg(r.reaction order by r.reaction), '[]'::jsonb)
                              from public.post_reactions r where r.post_id = s.id and r.user_id = v_uid),
           'comments', (select coalesce(jsonb_agg(jsonb_build_object(
                                  'id', c.id, 'post_id', c.post_id, 'parent_id', c.parent_id, 'body', c.body,
                                  'created_at', c.created_at, 'author', public.social_person(c.author_id),
                                  'can_delete', (v_uid is not null and (c.author_id = v_uid or s.author_id = v_uid)))
                                order by c.created_at), '[]'::jsonb)
                          from (select cm.* from public.comments cm join public.profiles ca on ca.id = cm.author_id
                                 where cm.post_id = s.id and cm.parent_id is null and cm.deleted_at is null
                                   and (cm.author_id = v_uid
                                        or (not ca.shadow_banned and ca.deleted_at is null
                                            and (v_uid is null or not public.is_blocked_between(cm.author_id, v_uid))))
                                 order by cm.created_at desc limit 2) c)
         ) order by s.score desc, s.created_at desc), '[]'::jsonb)
    into v_out
    from page s;
  return v_out;
end;
$$;

create or replace function public.get_post_comments(p_post uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_post_author uuid;
begin
  if not public.can_view_post(v_uid, p_post) then raise exception 'post_not_found' using errcode = 'P0002'; end if;
  select author_id into v_post_author from public.posts where id = p_post;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'post_id', c.post_id, 'parent_id', c.parent_id, 'body', c.body, 'created_at', c.created_at,
             'author', public.social_person(c.author_id),
             'can_delete', (v_uid is not null and (c.author_id = v_uid or v_post_author = v_uid)))
           order by c.created_at)
      from public.comments c join public.profiles ca on ca.id = c.author_id
     where c.post_id = p_post and c.deleted_at is null
       and (c.parent_id is null or exists (select 1 from public.comments pc where pc.id = c.parent_id and pc.deleted_at is null))
       and (c.author_id = v_uid
            or (not ca.shadow_banned and ca.deleted_at is null
                and (v_uid is null or not public.is_blocked_between(c.author_id, v_uid))))
  ), '[]'::jsonb);
end;
$$;

-- ── Groves (§16) ────────────────────────────────────────────────────────

-- Crest: shape, emblem and two colours. Mirrors CREST_SHAPES, CREST_EMBLEMS
-- and parseCrest() in lib/social/crest.ts.
create or replace function public.validate_crest(p_crest jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_shape text := p_crest ->> 'shape';
  v_emblem text := p_crest ->> 'emblem';
  v_primary text := lower(coalesce(p_crest ->> 'primary', ''));
  v_secondary text := lower(coalesce(p_crest ->> 'secondary', ''));
begin
  if p_crest is null or jsonb_typeof(p_crest) <> 'object'
     or v_shape is null or v_shape not in ('shield', 'roundel', 'hexagon', 'leaf', 'pennant')
     or v_emblem is null or v_emblem not in ('sprout', 'wave', 'sun', 'mountain', 'drop', 'bolt', 'tree', 'bee', 'bike', 'flame')
     or v_primary !~ '^#[0-9a-f]{6}$' or v_secondary !~ '^#[0-9a-f]{6}$' or v_primary = v_secondary then
    raise exception 'invalid_crest' using errcode = '22023';
  end if;
  return jsonb_build_object('shape', v_shape, 'emblem', v_emblem, 'primary', v_primary, 'secondary', v_secondary);
end;
$$;

-- Each Grove has one chat channel; membership follows the roster.
create or replace function public.guild_channel_join(p_guild uuid, p_user uuid, p_role text default 'member')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_conv uuid;
  v_name text;
begin
  select id into v_conv from public.conversations where kind = 'guild' and guild_id = p_guild order by created_at limit 1;
  if v_conv is null then
    select name into v_name from public.guilds where id = p_guild;
    insert into public.conversations (kind, title, guild_id) values ('guild', v_name, p_guild) returning id into v_conv;
  end if;
  insert into public.conversation_members (conversation_id, user_id, role, last_read_at)
  values (v_conv, p_user, case p_role when 'owner' then 'owner' when 'officer' then 'admin' else 'member' end, now())
  on conflict (conversation_id, user_id) do update set role = excluded.role;
  return v_conv;
end;
$$;

create or replace function public.guild_channel_leave(p_guild uuid, p_user uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.conversation_members cm
   using public.conversations c
   where c.id = cm.conversation_id and c.kind = 'guild' and c.guild_id = p_guild and cm.user_id = p_user;
$$;

-- Founding costs guild_creation_cost (10,000) through credit_user() with a
-- negative amount; credit_user → post_ledger refuses an overdraw, and the
-- explicit check first gives the caller a clean insufficient_funds.
create or replace function public.create_guild(p_name text, p_slug text, p_tagline text, p_crest jsonb,
                                               p_join_policy text default 'request', p_weekly_target bigint default 10000)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_name text := btrim(coalesce(p_name, ''));
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_tagline text := nullif(btrim(coalesce(p_tagline, '')), '');
  v_crest jsonb;
  v_cost bigint := public.cfg_num('guild_creation_cost', 10000)::bigint;
  v_balance bigint;
  v_id uuid;
  e public.ledger_entries;
begin
  if me.tier < 2 then raise exception 'tier_too_low' using errcode = 'P0001'; end if;
  if char_length(v_name) < 3 or char_length(v_name) > 40 then raise exception 'grove_name_invalid' using errcode = '22023'; end if;
  if v_slug !~ '^[a-z0-9-]{3,40}$' or v_slug ~ '(^-|-$|--)' then raise exception 'grove_slug_invalid' using errcode = '22023'; end if;
  if v_tagline is not null and char_length(v_tagline) > 120 then raise exception 'grove_tagline_invalid' using errcode = '22023'; end if;
  if p_join_policy is null or p_join_policy not in ('open', 'request', 'invite') then raise exception 'invalid_join_policy' using errcode = '22023'; end if;
  if p_weekly_target is null or p_weekly_target < 1000 or p_weekly_target > 250000 then raise exception 'invalid_weekly_target' using errcode = '22023'; end if;
  v_crest := public.validate_crest(p_crest);
  if exists (select 1 from public.guild_members where user_id = me.id) then raise exception 'already_in_grove' using errcode = 'P0001'; end if;
  if exists (select 1 from public.guilds where slug = v_slug) then raise exception 'grove_slug_taken' using errcode = 'P0001'; end if;
  select balance into v_balance from public.wallets where user_id = me.id;
  if coalesce(v_balance, 0) < v_cost then
    raise exception 'insufficient_funds' using errcode = 'P0001', detail = format('cost %s, balance %s', v_cost, coalesce(v_balance, 0));
  end if;

  insert into public.guilds (slug, name, tagline, crest, owner_id, join_policy, weekly_target)
  values (v_slug, v_name, v_tagline, v_crest, me.id, p_join_policy, p_weekly_target)
  returning id into v_id;
  e := public.credit_user(me.id, -v_cost, 'guild_creation', 'guild', v_id, 'guild-create:' || v_id::text,
                          jsonb_build_object('slug', v_slug, 'name', v_name));
  insert into public.guild_members (guild_id, user_id, role) values (v_id, me.id, 'owner');
  delete from public.guild_join_requests where user_id = me.id;
  perform public.guild_channel_join(v_id, me.id, 'owner');
  return jsonb_build_object('id', v_id, 'slug', v_slug, 'cost', v_cost, 'balance', e.balance_after, 'locked', e.locked_after);
end;
$$;

-- Owners and officers edit the crest, tagline, policy and weekly target.
create or replace function public.update_guild(p_guild uuid, p_tagline text, p_crest jsonb, p_join_policy text, p_weekly_target bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_tagline text := nullif(btrim(coalesce(p_tagline, '')), '');
begin
  if not exists (select 1 from public.guild_members where guild_id = p_guild and user_id = me.id and role in ('owner', 'officer')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_tagline is not null and char_length(v_tagline) > 120 then raise exception 'grove_tagline_invalid' using errcode = '22023'; end if;
  if p_join_policy is null or p_join_policy not in ('open', 'request', 'invite') then raise exception 'invalid_join_policy' using errcode = '22023'; end if;
  if p_weekly_target is null or p_weekly_target < 1000 or p_weekly_target > 250000 then raise exception 'invalid_weekly_target' using errcode = '22023'; end if;
  update public.guilds
     set tagline = v_tagline, crest = public.validate_crest(p_crest), join_policy = p_join_policy, weekly_target = p_weekly_target
   where id = p_guild;
end;
$$;

create or replace function public.join_guild(p_guild uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  g public.guilds;
  v_conv uuid;
begin
  select * into g from public.guilds where id = p_guild for update;
  if not found then raise exception 'grove_not_found' using errcode = 'P0002'; end if;
  if me.tier < 1 then raise exception 'tier_too_low' using errcode = 'P0001'; end if;
  if g.join_policy = 'request' then raise exception 'grove_requires_request' using errcode = 'P0001'; end if;
  if g.join_policy <> 'open' or public.is_blocked_between(g.owner_id, me.id) then raise exception 'grove_closed' using errcode = 'P0001'; end if;
  if exists (select 1 from public.guild_members where user_id = me.id) then raise exception 'already_in_grove' using errcode = 'P0001'; end if;
  if (select count(*) from public.guild_members where guild_id = p_guild) >= g.member_limit then raise exception 'grove_full' using errcode = 'P0001'; end if;
  insert into public.guild_members (guild_id, user_id, role) values (p_guild, me.id, 'member');
  delete from public.guild_join_requests where user_id = me.id;
  v_conv := public.guild_channel_join(p_guild, me.id, 'member');
  return jsonb_build_object('slug', g.slug, 'channel_id', v_conv);
end;
$$;

-- Request-only Groves keep an officer-managed queue (§16).
create or replace function public.request_join(p_guild uuid, p_message text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  g public.guilds;
  v_msg text := nullif(btrim(coalesce(p_message, '')), '');
  v_name text;
begin
  select * into g from public.guilds where id = p_guild;
  if not found then raise exception 'grove_not_found' using errcode = 'P0002'; end if;
  if me.tier < 1 then raise exception 'tier_too_low' using errcode = 'P0001'; end if;
  if g.join_policy = 'open' then raise exception 'grove_is_open' using errcode = 'P0001'; end if;
  if g.join_policy <> 'request' or public.is_blocked_between(g.owner_id, me.id) then raise exception 'grove_closed' using errcode = 'P0001'; end if;
  if exists (select 1 from public.guild_members where user_id = me.id) then raise exception 'already_in_grove' using errcode = 'P0001'; end if;
  if (select count(*) from public.guild_members where guild_id = p_guild) >= g.member_limit then raise exception 'grove_full' using errcode = 'P0001'; end if;
  if v_msg is not null and char_length(v_msg) > 280 then raise exception 'request_message_too_long' using errcode = '22023'; end if;
  if (select count(*) from public.guild_join_requests where user_id = me.id and guild_id <> p_guild) >= 3 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  insert into public.guild_join_requests (guild_id, user_id, message) values (p_guild, me.id, v_msg)
  on conflict (guild_id, user_id) do update set message = excluded.message, created_at = now();
  v_name := coalesce(nullif(trim(me.display_name), ''), me.username::text);
  insert into public.notifications (user_id, kind, title, body, data)
  select m.user_id, 'social', v_name || ' asked to join ' || g.name, coalesce(v_msg, 'Review the request on the Grove page.'),
         jsonb_build_object('href', '/community/groves/' || g.slug)
    from public.guild_members m where m.guild_id = p_guild and m.role in ('owner', 'officer');
end;
$$;

create or replace function public.cancel_join_request(p_guild uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  delete from public.guild_join_requests where guild_id = p_guild and user_id = me.id;
  if not found then raise exception 'request_not_found' using errcode = 'P0002'; end if;
end;
$$;

create or replace function public.decide_join_request(p_guild uuid, p_user uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  g public.guilds;
begin
  if not exists (select 1 from public.guild_members where guild_id = p_guild and user_id = me.id and role in ('owner', 'officer')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into g from public.guilds where id = p_guild for update;
  delete from public.guild_join_requests where guild_id = p_guild and user_id = p_user;
  if not found then raise exception 'request_not_found' using errcode = 'P0002'; end if;
  if coalesce(p_approve, false) then
    if exists (select 1 from public.guild_members where user_id = p_user) then raise exception 'already_in_grove' using errcode = 'P0001'; end if;
    if (select count(*) from public.guild_members where guild_id = p_guild) >= g.member_limit then raise exception 'grove_full' using errcode = 'P0001'; end if;
    insert into public.guild_members (guild_id, user_id, role) values (p_guild, p_user, 'member');
    delete from public.guild_join_requests where user_id = p_user;
    perform public.guild_channel_join(p_guild, p_user, 'member');
    insert into public.notifications (user_id, kind, title, body, data)
    values (p_user, 'social', 'Welcome to ' || g.name, 'Your request was accepted. Say hello in the Grove channel.',
            jsonb_build_object('href', '/community/groves/' || g.slug));
  else
    insert into public.notifications (user_id, kind, title, body, data)
    values (p_user, 'social', 'Request to join ' || g.name || ' declined', 'There are other Groves to explore on the Community page.',
            jsonb_build_object('href', '/community?tab=groves'));
  end if;
end;
$$;

-- Leaving: an owner hands the Grove to the longest-serving officer, else
-- the longest-serving member. The last one out closes it; Spark spent on
-- founding is a sink and is never refunded.
create or replace function public.leave_guild()
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  m public.guild_members;
  v_next uuid;
  v_name text;
begin
  select * into m from public.guild_members where user_id = me.id;
  if not found then raise exception 'not_in_grove' using errcode = 'P0002'; end if;
  perform 1 from public.guilds where id = m.guild_id for update;
  delete from public.guild_members where guild_id = m.guild_id and user_id = me.id;
  perform public.guild_channel_leave(m.guild_id, me.id);
  if m.role = 'owner' then
    select user_id into v_next from public.guild_members where guild_id = m.guild_id
     order by (role = 'officer') desc, joined_at asc limit 1;
    if v_next is null then
      delete from public.guilds where id = m.guild_id;
    else
      update public.guild_members set role = 'owner' where guild_id = m.guild_id and user_id = v_next;
      update public.guilds set owner_id = v_next where id = m.guild_id returning name into v_name;
      perform public.guild_channel_join(m.guild_id, v_next, 'owner');
      insert into public.notifications (user_id, kind, title, body, data)
      select v_next, 'social', 'You now lead ' || v_name, 'The previous owner left and handed the Grove to you.',
             jsonb_build_object('href', '/community/groves/' || slug) from public.guilds where id = m.guild_id;
    end if;
  end if;
end;
$$;

create or replace function public.set_guild_role(p_guild uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  if p_role is null or p_role not in ('officer', 'member') then raise exception 'invalid_role' using errcode = '22023'; end if;
  if not exists (select 1 from public.guild_members where guild_id = p_guild and user_id = me.id and role = 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.guild_members set role = p_role where guild_id = p_guild and user_id = p_user and role <> 'owner';
  if not found then raise exception 'member_not_found' using errcode = 'P0002'; end if;
  perform public.guild_channel_join(p_guild, p_user, p_role);
end;
$$;

-- Owners remove anyone; officers remove members only.
create or replace function public.remove_guild_member(p_guild uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_mine text;
  v_theirs text;
begin
  select role into v_mine from public.guild_members where guild_id = p_guild and user_id = me.id;
  select role into v_theirs from public.guild_members where guild_id = p_guild and user_id = p_user;
  if v_theirs is null then raise exception 'member_not_found' using errcode = 'P0002'; end if;
  if p_user = me.id or v_theirs = 'owner' or v_mine is null or v_mine = 'member' or (v_mine = 'officer' and v_theirs <> 'member') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.guild_members where guild_id = p_guild and user_id = p_user;
  perform public.guild_channel_leave(p_guild, p_user);
end;
$$;

-- Weekly points are earned activity since the Monday 00:00 UTC reset — the
-- same reasons as the weekly board, counted from when each member joined,
-- so joining a Grove never imports a week. Shadow-banned members add nothing.
create or replace function public.get_grove_standings(p_limit integer default 50)
returns table (rank bigint, id uuid, slug text, name text, tagline text, crest jsonb, join_policy text,
               member_count bigint, member_limit integer, weekly_points bigint, weekly_target bigint, is_mine boolean)
language sql stable security definer set search_path = '' as $$
  with pts as (
    select m.guild_id,
           count(distinct m.user_id) as members,
           coalesce(sum(l.amount) filter (where not pr.shadow_banned), 0)::bigint as weekly
      from public.guild_members m
      join public.profiles pr on pr.id = m.user_id
      left join public.ledger_entries l
        on l.user_id = m.user_id and l.amount > 0
       and l.reason in ('task_verified', 'task_bonus', 'streak_milestone', 'learn_completed', 'quiz_perfect', 'event_reward')
       and l.created_at >= greatest(public.week_start(now()), m.joined_at)
     group by m.guild_id
  )
  select rank() over (order by coalesce(p.weekly, 0) desc, g.created_at asc),
         g.id, g.slug, g.name, g.tagline, g.crest, g.join_policy,
         coalesce(p.members, 0), g.member_limit, coalesce(p.weekly, 0), g.weekly_target,
         exists (select 1 from public.guild_members mm where mm.guild_id = g.id and mm.user_id = auth.uid())
    from public.guilds g
    left join pts p on p.guild_id = g.id
   order by 1, g.name
   limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

-- One Grove with its internal leaderboard. Join requests are included only
-- for its owner and officers; the channel id only for members.
create or replace function public.get_grove(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  g public.guilds;
  v_role text;
  v_channel uuid;
  v_week timestamptz := public.week_start(now());
begin
  select * into g from public.guilds where slug = lower(btrim(coalesce(p_slug, '')));
  if not found then return null; end if;
  select role into v_role from public.guild_members where guild_id = g.id and user_id = v_uid;
  if v_role is not null then
    select id into v_channel from public.conversations where kind = 'guild' and guild_id = g.id order by created_at limit 1;
  end if;
  return jsonb_build_object(
    'id', g.id, 'slug', g.slug, 'name', g.name, 'tagline', g.tagline, 'crest', g.crest,
    'join_policy', g.join_policy, 'member_limit', g.member_limit, 'weekly_target', g.weekly_target,
    'created_at', g.created_at, 'owner', public.social_person(g.owner_id),
    'my_role', v_role,
    'requested', v_uid is not null and exists (select 1 from public.guild_join_requests where guild_id = g.id and user_id = v_uid),
    'channel_id', v_channel,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'person', public.social_person(m.user_id), 'role', m.role, 'joined_at', m.joined_at,
               'weekly', case when pr.shadow_banned and m.user_id is distinct from v_uid then 0 else coalesce(w.points, 0) end)
             order by case when pr.shadow_banned and m.user_id is distinct from v_uid then 0 else coalesce(w.points, 0) end desc, m.joined_at)
        from public.guild_members m
        join public.profiles pr on pr.id = m.user_id
        left join lateral (
          select sum(l.amount)::bigint as points from public.ledger_entries l
           where l.user_id = m.user_id and l.amount > 0
             and l.reason in ('task_verified', 'task_bonus', 'streak_milestone', 'learn_completed', 'quiz_perfect', 'event_reward')
             and l.created_at >= greatest(v_week, m.joined_at)) w on true
       where m.guild_id = g.id), '[]'::jsonb),
    'requests', case when v_role in ('owner', 'officer') then coalesce((
      select jsonb_agg(jsonb_build_object('person', public.social_person(r.user_id), 'message', r.message, 'created_at', r.created_at)
                       order by r.created_at)
        from public.guild_join_requests r where r.guild_id = g.id), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

-- ── Messages (§17) ──────────────────────────────────────────────────────
create index if not exists messages_sender_idx on public.messages (sender_id, created_at desc);
create index if not exists comments_author_idx on public.comments (author_id, created_at desc);
create index if not exists reports_reporter_idx on public.reports (reporter_id, created_at desc);

-- A message as the viewer sees it: deleted messages keep a placeholder, and
-- a reply preview from someone they've blocked shows as unavailable.
create or replace function public.message_json(p_id uuid, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'conversation_id', m.conversation_id, 'sender', public.social_person(m.sender_id),
    'body', case when m.deleted_at is null then m.body end,
    'created_at', m.created_at, 'edited_at', m.edited_at, 'deleted_at', m.deleted_at,
    'reactions', case when m.deleted_at is null then m.reactions else '{}'::jsonb end,
    'reply_to', (select jsonb_build_object(
                   'id', r.id,
                   'sender_name', coalesce(nullif(trim(rp.display_name), ''), rp.username::text),
                   'body', case when r.deleted_at is null and (r.sender_id = p_viewer or not public.is_blocked_between(r.sender_id, p_viewer))
                                then left(r.body, 160) end,
                   'deleted', r.deleted_at is not null)
                   from public.messages r join public.profiles rp on rp.id = r.sender_id where r.id = m.reply_to))
    from public.messages m where m.id = p_id;
$$;

-- Opens (or reuses) a DM. Blocks refuse it outright; someone who doesn't
-- follow the sender gets it in Requests (§17). New DMs per day scale with tier.
create or replace function public.start_conversation(p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_conv uuid;
  v_recent integer;
  v_follows_me boolean;
begin
  if p_user is null or p_user = me.id then raise exception 'cannot_message_self' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.profiles where id = p_user and deleted_at is null) then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;
  if public.is_blocked_between(me.id, p_user) then raise exception 'blocked' using errcode = 'P0001'; end if;
  select c.id into v_conv from public.conversations c
   where c.kind = 'dm'
     and exists (select 1 from public.conversation_members a where a.conversation_id = c.id and a.user_id = me.id)
     and exists (select 1 from public.conversation_members b where b.conversation_id = c.id and b.user_id = p_user)
   order by c.created_at limit 1;
  if v_conv is not null then return v_conv; end if;
  select count(*) into v_recent
    from public.conversations c
    join public.conversation_members a on a.conversation_id = c.id and a.user_id = me.id and a.role = 'owner'
   where c.kind = 'dm' and c.created_at > now() - interval '1 day';
  if v_recent >= public.social_limit('new_dm_day', me.tier) then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  v_follows_me := exists (select 1 from public.follows where follower_id = p_user and following_id = me.id);
  insert into public.conversations (kind) values ('dm') returning id into v_conv;
  insert into public.conversation_members (conversation_id, user_id, role, is_request, last_read_at)
  values (v_conv, me.id, 'owner', false, now()),
         (v_conv, p_user, 'member', not v_follows_me, null);
  return v_conv;
end;
$$;

create or replace function public.send_message(p_conversation uuid, p_body text, p_reply_to uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  c public.conversations;
  v_member boolean;
  v_body text := btrim(coalesce(p_body, ''));
  v_other uuid;
  v_other_request boolean;
  v_members integer;
  v_minute integer;
  v_day integer;
  v_sent integer;
  v_id uuid;
begin
  if char_length(v_body) < 1 then raise exception 'message_empty' using errcode = '22023'; end if;
  if char_length(v_body) > 4000 then raise exception 'message_too_long' using errcode = '22023'; end if;
  if regexp_replace(v_body, E'[\\n\\r\\t]', '', 'g') ~ '[[:cntrl:]]' then raise exception 'invalid_characters' using errcode = '22023'; end if;
  select * into c from public.conversations where id = p_conversation;
  v_member := exists (select 1 from public.conversation_members where conversation_id = p_conversation and user_id = me.id);
  if c.id is null or not v_member then raise exception 'conversation_not_found' using errcode = 'P0002'; end if;

  if c.kind = 'dm' then
    select count(*) into v_members from public.conversation_members where conversation_id = p_conversation;
    select user_id, is_request into v_other, v_other_request
      from public.conversation_members where conversation_id = p_conversation and user_id <> me.id limit 1;
    if v_other is null or v_members < 2 then raise exception 'conversation_closed' using errcode = 'P0001'; end if;
    if public.is_blocked_between(me.id, v_other) then raise exception 'blocked' using errcode = 'P0001'; end if;
    -- Until a request is accepted, a stranger gets three messages.
    if v_other_request then
      select count(*) into v_sent from public.messages where conversation_id = p_conversation and sender_id = me.id;
      if v_sent >= 3 then raise exception 'request_pending' using errcode = 'P0001'; end if;
    end if;
  elsif c.kind = 'guild' and not exists (select 1 from public.guild_members where guild_id = c.guild_id and user_id = me.id) then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;

  if p_reply_to is not null and not exists (select 1 from public.messages where id = p_reply_to and conversation_id = p_conversation) then
    raise exception 'reply_not_found' using errcode = 'P0002';
  end if;

  select count(*) filter (where created_at > now() - interval '1 minute'), count(*)
    into v_minute, v_day
    from public.messages where sender_id = me.id and created_at > now() - interval '1 day';
  if v_minute >= public.social_limit('message_minute', me.tier) or v_day >= public.social_limit('message_day', me.tier) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.messages (conversation_id, sender_id, body, reply_to)
  values (p_conversation, me.id, v_body, p_reply_to) returning id into v_id;
  -- Writing back accepts a request.
  update public.conversation_members set last_read_at = now(), is_request = false
   where conversation_id = p_conversation and user_id = me.id;
  return public.message_json(v_id, me.id);
end;
$$;

-- Edits within 24 hours by the sender; deletes leave a placeholder (§6.3).
create or replace function public.edit_message(p_message uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
begin
  if char_length(v_body) < 1 then raise exception 'message_empty' using errcode = '22023'; end if;
  if char_length(v_body) > 4000 then raise exception 'message_too_long' using errcode = '22023'; end if;
  if regexp_replace(v_body, E'[\\n\\r\\t]', '', 'g') ~ '[[:cntrl:]]' then raise exception 'invalid_characters' using errcode = '22023'; end if;
  update public.messages m set body = v_body, edited_at = now()
   where m.id = p_message and m.sender_id = me.id and m.deleted_at is null
     and m.created_at > now() - interval '24 hours'
     and exists (select 1 from public.conversation_members cm where cm.conversation_id = m.conversation_id and cm.user_id = me.id)
  returning m.id into v_id;
  if v_id is null then raise exception 'message_not_editable' using errcode = 'P0001'; end if;
  return public.message_json(v_id, me.id);
end;
$$;

create or replace function public.delete_message(p_message uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  update public.messages set deleted_at = now(), body = null, media = '[]'::jsonb, reactions = '{}'::jsonb
   where id = p_message and sender_id = me.id and deleted_at is null;
  if not found then raise exception 'message_not_found' using errcode = 'P0002'; end if;
end;
$$;

-- Reactions: emoji → [user ids]. Mirrors MESSAGE_REACTIONS in lib/social/reactions.ts.
create or replace function public.react_message(p_message uuid, p_emoji text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  m public.messages;
  v_list jsonb;
  v_reactions jsonb;
begin
  if p_emoji is null or p_emoji not in ('🌱', '💚', '👏', '😂', '😮', '🔥') then raise exception 'invalid_reaction' using errcode = '22023'; end if;
  select * into m from public.messages where id = p_message for update;
  if not found or m.deleted_at is not null
     or not exists (select 1 from public.conversation_members where conversation_id = m.conversation_id and user_id = me.id)
     or (m.sender_id <> me.id and public.is_blocked_between(m.sender_id, me.id)) then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;
  v_list := coalesce(m.reactions -> p_emoji, '[]'::jsonb);
  if v_list ? me.id::text then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into v_list from jsonb_array_elements_text(v_list) x where x <> me.id::text;
  else
    v_list := v_list || to_jsonb(me.id::text);
  end if;
  v_reactions := case when jsonb_array_length(v_list) = 0 then coalesce(m.reactions, '{}'::jsonb) - p_emoji
                      else jsonb_set(coalesce(m.reactions, '{}'::jsonb), array[p_emoji], v_list) end;
  update public.messages set reactions = v_reactions where id = p_message;
  return v_reactions;
end;
$$;

-- Accept moves a request into the inbox; decline removes it from yours.
create or replace function public.respond_message_request(p_conversation uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  if not exists (select 1 from public.conversation_members where conversation_id = p_conversation and user_id = me.id and is_request) then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if coalesce(p_accept, false) then
    update public.conversation_members set is_request = false, last_read_at = now()
     where conversation_id = p_conversation and user_id = me.id;
  else
    delete from public.conversation_members where conversation_id = p_conversation and user_id = me.id;
  end if;
end;
$$;

create or replace function public.mark_conversation_read(p_conversation uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_at timestamptz;
begin
  update public.conversation_members set last_read_at = now()
   where conversation_id = p_conversation and user_id = me.id
  returning last_read_at into v_at;
  if v_at is null then raise exception 'conversation_not_found' using errcode = 'P0002'; end if;
  return v_at;
end;
$$;

-- The inbox: unread counts, last message, pinned first. DMs with anyone
-- blocked either way disappear entirely; blocked senders never count.
create or replace function public.get_my_conversations()
returns jsonb language sql stable security definer set search_path = '' as $$
  with mine as (
    select cm.conversation_id, cm.pinned, cm.muted, cm.is_request, cm.last_read_at, c.kind, c.title, c.guild_id, c.created_at
      from public.conversation_members cm
      join public.conversations c on c.id = cm.conversation_id
     where cm.user_id = auth.uid()
  ), enriched as (
    select m.*,
           (select o.user_id from public.conversation_members o
             where o.conversation_id = m.conversation_id and o.user_id <> auth.uid() order by o.joined_at limit 1) as peer_id,
           (select count(*) from public.conversation_members o where o.conversation_id = m.conversation_id) as member_count,
           (select lm from public.messages lm
             where lm.conversation_id = m.conversation_id
               and (lm.sender_id = auth.uid() or not public.is_blocked_between(lm.sender_id, auth.uid()))
             order by lm.created_at desc limit 1) as last_msg,
           (select count(*) from public.messages um
             where um.conversation_id = m.conversation_id and um.sender_id <> auth.uid() and um.deleted_at is null
               and um.created_at > coalesce(m.last_read_at, '-infinity'::timestamptz)
               and not public.is_blocked_between(um.sender_id, auth.uid())) as unread
      from mine m
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.conversation_id, 'kind', e.kind, 'title', e.title,
           'pinned', e.pinned, 'muted', e.muted, 'is_request', e.is_request,
           'last_read_at', e.last_read_at, 'member_count', e.member_count, 'unread', e.unread, 'created_at', e.created_at,
           'peer', case when e.kind = 'dm' and e.peer_id is not null then public.social_person(e.peer_id) end,
           'grove', case when e.kind = 'guild' then (select jsonb_build_object('slug', g.slug, 'name', g.name, 'crest', g.crest)
                                                       from public.guilds g where g.id = e.guild_id) end,
           'last_message', case when (e.last_msg).id is not null then jsonb_build_object(
               'body', case when (e.last_msg).deleted_at is null then left((e.last_msg).body, 160) end,
               'sender_id', (e.last_msg).sender_id,
               'sender_name', (select coalesce(nullif(trim(p.display_name), ''), p.username::text) from public.profiles p where p.id = (e.last_msg).sender_id),
               'created_at', (e.last_msg).created_at,
               'deleted', (e.last_msg).deleted_at is not null) end)
         order by e.pinned desc, coalesce((e.last_msg).created_at, e.created_at) desc), '[]'::jsonb)
    from enriched e
   where not (e.kind = 'dm' and e.peer_id is not null and public.is_blocked_between(e.peer_id, auth.uid()));
$$;

-- A page of a thread, oldest first, with members' read positions. Read
-- positions of someone who hasn't accepted the request stay hidden.
create or replace function public.get_thread(p_conversation uuid, p_before timestamptz default null, p_limit integer default 60)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 200);
  v_rows jsonb;
  v_count integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not exists (select 1 from public.conversation_members where conversation_id = p_conversation and user_id = v_uid) then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;
  select count(*) into v_count from (
    select 1 from public.messages m
     where m.conversation_id = p_conversation and (p_before is null or m.created_at < p_before)
       and (m.sender_id = v_uid or not public.is_blocked_between(m.sender_id, v_uid))
     limit v_limit + 1) x;
  select coalesce(jsonb_agg(public.message_json(p.id, v_uid) order by p.created_at), '[]'::jsonb) into v_rows
    from (select m.id, m.created_at from public.messages m
           where m.conversation_id = p_conversation and (p_before is null or m.created_at < p_before)
             and (m.sender_id = v_uid or not public.is_blocked_between(m.sender_id, v_uid))
           order by m.created_at desc limit v_limit) p;
  return jsonb_build_object(
    'messages', v_rows,
    'has_more', v_count > v_limit,
    'members', (select coalesce(jsonb_agg(public.social_person(cm.user_id)
                                          || jsonb_build_object('role', cm.role, 'last_read_at', case when cm.is_request then null else cm.last_read_at end)
                                          order by cm.joined_at), '[]'::jsonb)
                  from public.conversation_members cm where cm.conversation_id = p_conversation));
end;
$$;

-- Search across the caller's own history (§17).
create or replace function public.search_messages(p_query text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_q text := btrim(coalesce(p_query, ''));
  v_like text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  v_like := '%' || replace(replace(replace(left(v_q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return coalesce((
    select jsonb_agg(jsonb_build_object('conversation_id', x.conversation_id, 'message_id', x.id, 'body', left(x.body, 200),
                                        'created_at', x.created_at, 'sender', public.social_person(x.sender_id))
                     order by x.created_at desc)
      from (select m.* from public.messages m
              join public.conversation_members cm on cm.conversation_id = m.conversation_id and cm.user_id = v_uid
             where m.deleted_at is null and m.body ilike v_like escape '\'
               and (m.sender_id = v_uid or not public.is_blocked_between(m.sender_id, v_uid))
             order by m.created_at desc limit 30) x), '[]'::jsonb);
end;
$$;

-- ── Duels (§23.2) ───────────────────────────────────────────────────────
-- Score = verified task points earned in the window (in the category, when
-- one is set). A proof submitted inside the window counts even when a slow
-- review verifies it later, as long as it is verified by settlement.
create or replace function public.duel_score(p_user uuid, p_category public.task_category, p_from timestamptz, p_to timestamptz)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(u.points_awarded), 0)::bigint
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.user_id = p_user and u.state = 'verified'
     and coalesce(u.submitted_at, u.resolved_at) >= p_from
     and coalesce(u.submitted_at, u.resolved_at) < p_to
     and (p_category is null or t.category = p_category);
$$;

create or replace function public.duel_max_stake(p_tier smallint)
returns bigint language sql stable set search_path = '' as $$
  select coalesce((public.cfg_json('duel_max_stake_by_tier', '[0,500,2000,5000,10000,25000]'::jsonb)
                   ->> least(greatest(coalesce(p_tier, 0), 0), 5)::integer)::bigint, 0);
$$;

create or replace function public.duel_json(d public.duels, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', d.id, 'state', d.state, 'category', d.category, 'duration_hours', d.duration_hours,
    'stake', d.stake, 'rake_bps', d.rake_bps, 'message', d.message,
    'challenger', public.social_person(d.challenger_id),
    'opponent', case when d.opponent_id is not null then public.social_person(d.opponent_id) end,
    'role', case when d.challenger_id = p_viewer then 'challenger' when d.opponent_id = p_viewer then 'opponent' else 'open' end,
    'starts_at', d.starts_at, 'ends_at', d.ends_at,
    'expires_at', case when d.state = 'pending' then d.created_at + interval '48 hours' end,
    'challenger_score', case when d.state = 'active' then public.duel_score(d.challenger_id, d.category, d.starts_at, least(now(), d.ends_at)) else d.challenger_score end,
    'opponent_score', case when d.state = 'active' then public.duel_score(d.opponent_id, d.category, d.starts_at, least(now(), d.ends_at)) else d.opponent_score end,
    'winner_id', d.winner_id, 'payout', d.payout,
    'created_at', d.created_at, 'settled_at', d.settled_at);
$$;

-- Calls off a pending duel and returns the challenger's stake in full.
create or replace function public.duel_close_pending(p_duel uuid, p_state text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.duels;
begin
  if p_state not in ('declined', 'cancelled', 'expired') then raise exception 'invalid_state' using errcode = '22023'; end if;
  select * into d from public.duels where id = p_duel for update;
  if not found or d.state <> 'pending' then return; end if;
  if d.stake > 0 then
    perform public.release_funds(d.challenger_id, d.stake, d.stake, 'pool_payout', 'duel', d.id,
      'duel:' || d.id::text || ':refund:' || d.challenger_id::text, jsonb_build_object('duel_id', d.id, 'outcome', p_state));
  end if;
  update public.duels set state = p_state, responded_at = coalesce(responded_at, now()) where id = d.id;
end;
$$;

-- Direct challenges go to someone you follow; opponent null opens it in the
-- lobby. A stake is locked now and matched by whoever accepts.
create or replace function public.create_duel(p_opponent uuid, p_category public.task_category, p_duration_hours integer,
                                              p_stake bigint default 0, p_message text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_stake bigint := coalesce(p_stake, 0);
  v_msg text := nullif(btrim(coalesce(p_message, '')), '');
  v_max bigint;
  v_id uuid;
  w public.wallets;
begin
  if coalesce(p_duration_hours, 0) not in (24, 72, 168) then raise exception 'invalid_duration' using errcode = '22023'; end if;
  if v_stake < 0 then raise exception 'invalid_stake' using errcode = '22023'; end if;
  if v_msg is not null and char_length(v_msg) > 140 then raise exception 'duel_message_too_long' using errcode = '22023'; end if;
  if p_opponent is not null then
    if p_opponent = me.id then raise exception 'cannot_duel_self' using errcode = 'P0001'; end if;
    if not exists (select 1 from public.profiles where id = p_opponent and deleted_at is null) then
      raise exception 'profile_not_found' using errcode = 'P0002';
    end if;
    if public.is_blocked_between(me.id, p_opponent) then raise exception 'blocked' using errcode = '42501'; end if;
    if not exists (select 1 from public.follows where follower_id = me.id and following_id = p_opponent) then
      raise exception 'duel_requires_follow' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.duels
                where state in ('pending', 'active')
                  and ((challenger_id = me.id and opponent_id = p_opponent) or (challenger_id = p_opponent and opponent_id = me.id))) then
      raise exception 'duel_exists' using errcode = 'P0001';
    end if;
  end if;
  if v_stake > 0 then
    if me.self_excluded_until is not null and me.self_excluded_until > now() then raise exception 'self_excluded' using errcode = 'P0001'; end if;
    v_max := public.duel_max_stake(me.tier);
    if v_stake > v_max then raise exception 'stake_too_high' using errcode = 'P0001', detail = v_max::text; end if;
  end if;
  if (select count(*) from public.duels where challenger_id = me.id and state = 'pending') >= 5 then
    raise exception 'too_many_open_duels' using errcode = 'P0001';
  end if;

  insert into public.duels (challenger_id, opponent_id, category, duration_hours, stake, rake_bps, message)
  values (me.id, p_opponent, p_category, p_duration_hours, v_stake,
          least(greatest(round(public.cfg_num('duel_rake', 0.05) * 10000), 0), 2000)::integer, v_msg)
  returning id into v_id;
  if v_stake > 0 then
    perform public.lock_funds(me.id, v_stake, 'pool_contribution', 'duel', v_id,
      'duel:' || v_id::text || ':lock:' || me.id::text, jsonb_build_object('duel_id', v_id));
  end if;
  if p_opponent is not null then
    insert into public.notifications (user_id, kind, title, body, data)
    values (p_opponent, 'social', coalesce(nullif(trim(me.display_name), ''), me.username::text) || ' challenged you to a duel',
            case when v_stake > 0 then format('%s Spark each, %s hours.', v_stake, p_duration_hours)
                 else format('Bragging rights, %s hours.', p_duration_hours) end,
            jsonb_build_object('href', '/community?tab=events', 'duel_id', v_id));
  end if;
  select * into w from public.wallets where user_id = me.id;
  return jsonb_build_object('id', v_id, 'balance', w.balance, 'locked', w.locked);
end;
$$;

create or replace function public.accept_duel(p_duel uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  d public.duels;
  v_max bigint;
  w public.wallets;
begin
  select * into d from public.duels where id = p_duel for update;
  if not found or d.state <> 'pending' or (d.opponent_id is not null and d.opponent_id <> me.id)
     or public.is_blocked_between(d.challenger_id, me.id) then
    raise exception 'duel_not_found' using errcode = 'P0002';
  end if;
  if d.challenger_id = me.id then raise exception 'cannot_duel_self' using errcode = 'P0001'; end if;
  if d.created_at < now() - interval '48 hours' then raise exception 'duel_expired' using errcode = 'P0001'; end if;
  if d.stake > 0 then
    if me.self_excluded_until is not null and me.self_excluded_until > now() then raise exception 'self_excluded' using errcode = 'P0001'; end if;
    v_max := public.duel_max_stake(me.tier);
    if d.stake > v_max then raise exception 'stake_too_high' using errcode = 'P0001', detail = v_max::text; end if;
    perform public.lock_funds(me.id, d.stake, 'pool_contribution', 'duel', d.id,
      'duel:' || d.id::text || ':lock:' || me.id::text, jsonb_build_object('duel_id', d.id));
  end if;
  update public.duels
     set opponent_id = me.id, state = 'active', responded_at = now(),
         starts_at = now(), ends_at = now() + make_interval(hours => d.duration_hours)
   where id = d.id;
  insert into public.notifications (user_id, kind, title, body, data)
  values (d.challenger_id, 'social', coalesce(nullif(trim(me.display_name), ''), me.username::text) || ' accepted your duel',
          format('It runs for %s hours from now. Good luck.', d.duration_hours),
          jsonb_build_object('href', '/community?tab=events', 'duel_id', d.id));
  select * into w from public.wallets where user_id = me.id;
  return jsonb_build_object('id', d.id, 'balance', w.balance, 'locked', w.locked, 'ends_at', now() + make_interval(hours => d.duration_hours));
end;
$$;

create or replace function public.decline_duel(p_duel uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  d public.duels;
begin
  select * into d from public.duels where id = p_duel and opponent_id = me.id and state = 'pending';
  if not found then raise exception 'duel_not_found' using errcode = 'P0002'; end if;
  perform public.duel_close_pending(d.id, 'declined');
  insert into public.notifications (user_id, kind, title, body, data)
  values (d.challenger_id, 'social', 'Duel declined',
          case when d.stake > 0 then format('Your %s Spark stake is back in your wallet.', d.stake) else 'Maybe another time.' end,
          jsonb_build_object('href', '/community?tab=events', 'duel_id', d.id));
end;
$$;

create or replace function public.cancel_duel(p_duel uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  w public.wallets;
begin
  if not exists (select 1 from public.duels where id = p_duel and challenger_id = me.id and state = 'pending') then
    raise exception 'duel_not_found' using errcode = 'P0002';
  end if;
  perform public.duel_close_pending(p_duel, 'cancelled');
  select * into w from public.wallets where user_id = me.id;
  return jsonb_build_object('balance', w.balance, 'locked', w.locked);
end;
$$;

-- Winner takes the pot minus the rake; a tie (including 0–0) refunds both.
-- The rake is destroyed: the loser's release burns their stake, the winner
-- gets their own stake back plus the other stake less the rake.
create or replace function public.duel_settle(p_duel uuid)
returns public.duels language plpgsql security definer set search_path = '' as $$
declare
  d public.duels;
  v_c bigint;
  v_o bigint;
  v_winner uuid;
  v_loser uuid;
  v_rake bigint := 0;
  v_prize bigint := 0;
  v_key text;
begin
  select * into d from public.duels where id = p_duel for update;
  if not found or d.state <> 'active' or d.ends_at > now() then return d; end if;
  v_c := public.duel_score(d.challenger_id, d.category, d.starts_at, d.ends_at);
  v_o := public.duel_score(d.opponent_id, d.category, d.starts_at, d.ends_at);
  v_key := 'duel:' || d.id::text || ':settle:';
  if v_c <> v_o then
    v_winner := case when v_c > v_o then d.challenger_id else d.opponent_id end;
    v_loser  := case when v_c > v_o then d.opponent_id else d.challenger_id end;
  end if;
  if d.stake > 0 then
    if v_winner is null then
      perform public.release_funds(d.challenger_id, d.stake, d.stake, 'pool_payout', 'duel', d.id, v_key || d.challenger_id::text,
        jsonb_build_object('duel_id', d.id, 'outcome', 'tie'));
      perform public.release_funds(d.opponent_id, d.stake, d.stake, 'pool_payout', 'duel', d.id, v_key || d.opponent_id::text,
        jsonb_build_object('duel_id', d.id, 'outcome', 'tie'));
    else
      v_rake := floor(2 * d.stake * d.rake_bps / 10000.0)::bigint;
      v_prize := 2 * d.stake - v_rake;
      perform public.release_funds(v_winner, d.stake, d.stake, 'pool_payout', 'duel', d.id, v_key || v_winner::text,
        jsonb_build_object('duel_id', d.id, 'outcome', 'won'));
      if v_prize - d.stake > 0 then
        perform public.credit_user(v_winner, v_prize - d.stake, 'pool_payout', 'duel', d.id, v_key || v_winner::text || ':win',
          jsonb_build_object('duel_id', d.id, 'outcome', 'won', 'rake', v_rake));
      end if;
      perform public.release_funds(v_loser, d.stake, 0, 'pool_contribution', 'duel', d.id, v_key || v_loser::text,
        jsonb_build_object('duel_id', d.id, 'outcome', 'lost'));
    end if;
  end if;
  update public.duels
     set state = 'settled', settled_at = now(), challenger_score = v_c, opponent_score = v_o,
         winner_id = v_winner, payout = case when v_winner is null then d.stake else v_prize end
   where id = d.id
  returning * into d;
  insert into public.notifications (user_id, kind, title, body, data)
  select u, 'social',
         case when v_winner is null then 'Your duel ended in a tie' when u = v_winner then 'You won your duel' else 'Your duel is over' end,
         format('Final score %s to %s.', case when u = d.challenger_id then v_c else v_o end, case when u = d.challenger_id then v_o else v_c end)
           || case when d.stake > 0 and v_winner is null then ' Stakes returned.'
                   when d.stake > 0 and u = v_winner then format(' +%s Spark.', v_prize - d.stake) else '' end,
         jsonb_build_object('href', '/community?tab=events', 'duel_id', d.id)
    from unnest(array[d.challenger_id, d.opponent_id]) as u;
  return d;
end;
$$;

-- Either participant can close a finished duel without waiting for the job.
create or replace function public.settle_duel(p_duel uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  d public.duels;
  w public.wallets;
begin
  select * into d from public.duels where id = p_duel and (challenger_id = me.id or opponent_id = me.id);
  if not found then raise exception 'duel_not_found' using errcode = 'P0002'; end if;
  if d.state = 'active' and d.ends_at > now() then raise exception 'duel_not_finished' using errcode = 'P0001'; end if;
  d := public.duel_settle(p_duel);
  select * into w from public.wallets where user_id = me.id;
  return jsonb_build_object('duel', public.duel_json(d, me.id), 'balance', w.balance, 'locked', w.locked);
end;
$$;

create or replace function public.get_duels()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mine', coalesce((select jsonb_agg(public.duel_json(d, auth.uid()) order by (d.state in ('pending', 'active')) desc, d.created_at desc)
                        from (select * from public.duels
                               where (challenger_id = auth.uid() or opponent_id = auth.uid())
                                 and (state in ('pending', 'active') or created_at > now() - interval '30 days')
                               order by created_at desc limit 30) d), '[]'::jsonb),
    'open', coalesce((select jsonb_agg(public.duel_json(d, auth.uid()) order by d.created_at desc)
                        from (select * from public.duels
                               where state = 'pending' and opponent_id is null and challenger_id <> auth.uid()
                                 and created_at > now() - interval '48 hours'
                                 and not public.is_blocked_between(challenger_id, auth.uid())
                               order by created_at desc limit 20) d), '[]'::jsonb),
    'max_stake', public.duel_max_stake((select tier from public.profiles where id = auth.uid())));
$$;

-- Scheduled: settle finished duels, expire challenges nobody took in 48 hours.
create or replace function public.job_settle_duels()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n integer := 0;
begin
  for r in select id from public.duels where state = 'active' and ends_at <= now() order by ends_at limit 500 loop
    begin
      perform public.duel_settle(r.id);
      n := n + 1;
    exception when others then
      raise warning 'duel % not settled: %', r.id, sqlerrm;
    end;
  end loop;
  for r in select id from public.duels where state = 'pending' and created_at < now() - interval '48 hours' limit 500 loop
    begin
      perform public.duel_close_pending(r.id, 'expired');
      n := n + 1;
    exception when others then
      raise warning 'duel % not expired: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end;
$$;

-- ── World events (§23.3) ────────────────────────────────────────────────
-- What one verified task adds to an event, by the event's unit.
create or replace function public.world_event_amount(p_unit text, p_points integer, p_co2 integer)
returns bigint language sql immutable parallel safe set search_path = '' as $$
  select case p_unit
           when 'co2_grams' then greatest(coalesce(p_co2, 0), 0)
           when 'spark' then greatest(coalesce(p_points, 0), 0)
           when 'points' then greatest(coalesce(p_points, 0), 0)
           else 1 end::bigint;
$$;

-- Verified tasks inside an event's window move its progress; the first time
-- the target falls, completed_at records it for the early bonus.
create or replace function public.world_event_progress()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cat public.task_category;
  v_co2 integer;
begin
  begin
    select category, co2_grams into v_cat, v_co2 from public.task_templates where id = new.template_id;
    update public.world_events e
       set progress = e.progress + public.world_event_amount(e.unit, new.points_awarded, v_co2),
           completed_at = case when e.completed_at is null
                                and e.progress + public.world_event_amount(e.unit, new.points_awarded, v_co2) >= e.target
                               then now() else e.completed_at end
     where e.starts_at <= now() and e.ends_at > now() and e.settled_at is null
       and (e.category is null or e.category = v_cat);
  exception when others then
    raise warning 'world event progress skipped for task %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
drop trigger if exists world_event_progress on public.user_tasks;
create trigger world_event_progress after update of state on public.user_tasks
  for each row when (new.state = 'verified' and old.state is distinct from 'verified')
  execute function public.world_event_progress();

create or replace function public.world_event_contribution(p_event uuid, p_user uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(public.world_event_amount(e.unit, u.points_awarded, t.co2_grams)), 0)::bigint
    from public.world_events e
    join public.user_tasks u on u.user_id = p_user and u.state = 'verified'
                            and u.resolved_at >= e.starts_at and u.resolved_at <= e.ends_at
    join public.task_templates t on t.id = u.template_id and (e.category is null or t.category = e.category)
   where e.id = p_event;
$$;

-- Tiered rewards: rewards.tiers = [{"min": n, "spark": s}] picks the best tier
-- reached; otherwise any contribution earns rewards.participant.
create or replace function public.world_event_reward(p_rewards jsonb, p_contributed bigint)
returns bigint language sql immutable set search_path = '' as $$
  select case
    when coalesce(p_contributed, 0) <= 0 then 0
    when jsonb_typeof(p_rewards -> 'tiers') = 'array' then
      coalesce((select max((x ->> 'spark')::bigint) from jsonb_array_elements(p_rewards -> 'tiers') x
                 where coalesce((x ->> 'min')::bigint, 1) <= p_contributed), 0)
    else greatest(coalesce((p_rewards ->> 'participant')::bigint, 0), 0)
  end;
$$;

create or replace function public.get_world_events()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'slug', e.slug, 'name', e.name, 'description', e.description, 'kind', e.kind,
           'category', e.category, 'target', e.target, 'progress', e.progress, 'unit', e.unit,
           'starts_at', e.starts_at, 'ends_at', e.ends_at, 'rewards', e.rewards, 'globe_marker', e.globe_marker,
           'completed_at', e.completed_at, 'settled_at', e.settled_at,
           'my_contribution', case when auth.uid() is null then 0 else public.world_event_contribution(e.id, auth.uid()) end,
           'participants', (select count(distinct u.user_id)
                              from public.user_tasks u join public.task_templates t on t.id = u.template_id
                             where u.state = 'verified' and u.resolved_at >= e.starts_at and u.resolved_at <= e.ends_at
                               and (e.category is null or t.category = e.category)))
         order by (e.ends_at > now()) desc, e.ends_at), '[]'::jsonb)
    from public.world_events e
   where e.starts_at <= now() + interval '14 days' and e.ends_at > now() - interval '7 days';
$$;

-- Scheduled: once an event ends, everyone who contributed is paid (when the
-- community hit the target), plus the early bonus when it fell with at least
-- rewards.early_hours (default 24) to spare. Idempotency keys make reruns safe.
create or replace function public.job_settle_world_events()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e public.world_events;
  r record;
  n integer := 0;
  v_amount bigint;
  v_early bigint;
  v_early_ok boolean;
begin
  for e in select * from public.world_events where ends_at <= now() and settled_at is null order by ends_at limit 20 loop
    begin
      v_early := greatest(coalesce((e.rewards ->> 'early_bonus')::bigint, 0), 0);
      v_early_ok := e.completed_at is not null
                    and e.completed_at <= e.ends_at - make_interval(secs => coalesce((e.rewards ->> 'early_hours')::numeric, 24) * 3600);
      if e.progress >= e.target then
        for r in select u.user_id, sum(public.world_event_amount(e.unit, u.points_awarded, t.co2_grams))::bigint as contributed
                   from public.user_tasks u
                   join public.task_templates t on t.id = u.template_id
                   join public.profiles p on p.id = u.user_id
                  where u.state = 'verified' and u.resolved_at >= e.starts_at and u.resolved_at <= e.ends_at
                    and (e.category is null or t.category = e.category)
                    and p.deleted_at is null and not p.shadow_banned
                  group by u.user_id
        loop
          v_amount := public.world_event_reward(e.rewards, r.contributed);
          if v_amount > 0 then
            perform public.credit_user(r.user_id, v_amount, 'event_reward', 'world_event', e.id,
              'event:' || e.id::text || ':' || r.user_id::text, jsonb_build_object('event', e.slug, 'contributed', r.contributed));
          end if;
          if v_early_ok and v_early > 0 then
            perform public.credit_user(r.user_id, v_early, 'event_reward', 'world_event', e.id,
              'event:' || e.id::text || ':early:' || r.user_id::text, jsonb_build_object('event', e.slug, 'early_bonus', true));
          end if;
          insert into public.notifications (user_id, kind, title, body, data)
          values (r.user_id, 'event', e.name || ': target reached',
                  format('You added %s. +%s Spark.', r.contributed, v_amount + case when v_early_ok then v_early else 0 end),
                  jsonb_build_object('href', '/community?tab=events', 'event', e.slug));
        end loop;
      end if;
      update public.world_events set settled_at = now() where id = e.id;
      n := n + 1;
    exception when others then
      raise warning 'world event % not settled: %', e.slug, sqlerrm;
    end;
  end loop;
  return n;
end;
$$;

-- ── Discover (§16) ──────────────────────────────────────────────────────
-- Never lists private profiles, people you block or who block you, people
-- you already follow, or yourself. "Nearby" uses only countries their owners
-- chose to show (privacy.locationLight); "rising" skips leaderboard opt-outs.
create or replace function public.get_discover()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  me public.profiles;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select * into me from public.profiles where id = v_uid;
  return (
    with cand as (
      select p.id, p.tier, p.interests, p.country, p.streak_current, p.created_at, p.settings, p.last_active_date,
             (select count(*) from public.follows f where f.following_id = p.id) as followers
        from public.profiles p
       where p.id <> v_uid and p.deleted_at is null and not p.shadow_banned
         and (p.banned_until is null or p.banned_until <= now())
         and coalesce(p.settings #>> '{privacy,visibility}', 'public') <> 'private'
         and not exists (select 1 from public.follows f where f.follower_id = v_uid and f.following_id = p.id)
         and not public.is_blocked_between(p.id, v_uid)
    ), interest as (
      select c.*, array(select unnest(c.interests) intersect select unnest(me.interests) order by 1) as shared
        from cand c where c.interests && me.interests
    ), gains as (
      select c.*, (select coalesce(sum(l.amount), 0) from public.ledger_entries l
                    where l.user_id = c.id and l.amount > 0 and l.created_at > now() - interval '7 days'
                      and public.is_faucet_reason(l.reason)) as weekly_gain
        from cand c
       where c.created_at > now() - interval '120 days'
         and coalesce(c.settings #> '{privacy,leaderboard}', 'true'::jsonb) <> 'false'::jsonb
    )
    select jsonb_build_object(
      'interests', coalesce((select jsonb_agg(public.social_person(x.id) || jsonb_build_object('shared', to_jsonb(x.shared), 'followers', x.followers, 'streak', x.streak_current))
                               from (select * from interest order by cardinality(shared) desc, streak_current desc, id limit 8) x), '[]'::jsonb),
      'nearby', coalesce((select jsonb_agg(public.social_person(x.id) || jsonb_build_object('country', x.country, 'followers', x.followers, 'streak', x.streak_current))
                            from (select * from cand
                                   where me.country is not null and country = me.country
                                     and settings #> '{privacy,locationLight}' = 'true'::jsonb
                                   order by last_active_date desc nulls last, id limit 8) x), '[]'::jsonb),
      'tier', coalesce((select jsonb_agg(public.social_person(x.id) || jsonb_build_object('followers', x.followers, 'streak', x.streak_current))
                          from (select * from cand where tier = me.tier
                                 order by last_active_date desc nulls last, streak_current desc, id limit 8) x), '[]'::jsonb),
      'rising', coalesce((select jsonb_agg(public.social_person(x.id) || jsonb_build_object('weekly_gain', x.weekly_gain, 'followers', x.followers, 'streak', x.streak_current))
                            from (select * from gains where weekly_gain > 0 order by weekly_gain desc, id limit 8) x), '[]'::jsonb)));
end;
$$;

-- ── Realtime (§8) ───────────────────────────────────────────────────────
-- New messages arrive through postgres_changes on public.messages (in the
-- publication since 1100; the messages_read policy filters them). Typing
-- indicators use private Broadcast channels named conv:<conversation id>;
-- only members may join, and never across a block.
create or replace function public.can_use_conv_topic(p_topic text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_conv uuid;
begin
  if auth.uid() is null or p_topic is null
     or p_topic !~ '^conv:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_conv := substring(p_topic from 6)::uuid;
  return exists (select 1 from public.conversation_members cm where cm.conversation_id = v_conv and cm.user_id = auth.uid())
     and not exists (select 1 from public.conversation_members o join public.conversations c on c.id = o.conversation_id
                      where o.conversation_id = v_conv and o.user_id <> auth.uid() and c.kind = 'dm'
                        and public.is_blocked_between(o.user_id, auth.uid()));
end;
$$;

do $$
begin
  if to_regclass('realtime.messages') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'realtime' and p.proname = 'topic') then
    execute 'drop policy if exists es_conv_broadcast_read on realtime.messages';
    execute 'drop policy if exists es_conv_broadcast_write on realtime.messages';
    execute $p$create policy es_conv_broadcast_read on realtime.messages for select to authenticated
              using (realtime.messages.extension in ('broadcast', 'presence') and public.can_use_conv_topic((select realtime.topic())))$p$;
    execute $p$create policy es_conv_broadcast_write on realtime.messages for insert to authenticated
              with check (realtime.messages.extension in ('broadcast', 'presence') and public.can_use_conv_topic((select realtime.topic())))$p$;
  else
    raise notice 'realtime.messages not found: conversation broadcast policies skipped';
  end if;
exception when others then
  raise notice 'realtime broadcast policies skipped: %', sqlerrm;
end $$;

-- ── Schedules (pg_cron is optional; see 1100) ───────────────────────────
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('es-social-duels', '*/10 * * * *', 'select public.job_settle_duels()');
    perform cron.schedule('es-world-events', '7,37 * * * *', 'select public.job_settle_world_events()');
  else
    raise notice 'pg_cron not available: schedule job_settle_duels and job_settle_world_events after enabling it';
  end if;
exception when others then
  raise notice 'social job scheduling skipped: %', sqlerrm;
end $$;

-- ── Grants ──────────────────────────────────────────────────────────────
-- 1000 removed the default EXECUTE on new functions; revoke explicitly anyway
-- so internal helpers stay private even where defaults differ.
revoke all on function
  public.posts_before_insert(), public.social_limit(text, smallint), public.social_actor(), public.social_person(uuid),
  public.can_view_post(uuid, uuid), public.feed_score(bigint, bigint, bigint, numeric, boolean),
  public.notify_mentions(uuid, text, text, text), public.create_milestone_post(uuid, text, text, jsonb),
  public.social_tier_milestone(), public.social_achievement_milestone(), public.social_ledger_milestone(),
  public.validate_crest(jsonb), public.guild_channel_join(uuid, uuid, text), public.guild_channel_leave(uuid, uuid),
  public.message_json(uuid, uuid),
  public.duel_score(uuid, public.task_category, timestamptz, timestamptz), public.duel_max_stake(smallint),
  public.duel_json(public.duels, uuid), public.duel_close_pending(uuid, text), public.duel_settle(uuid), public.job_settle_duels(),
  public.world_event_amount(text, integer, integer), public.world_event_progress(),
  public.world_event_contribution(uuid, uuid), public.world_event_reward(jsonb, bigint), public.job_settle_world_events()
  from public, anon, authenticated;

revoke all on function
  public.create_post(text, text, uuid), public.moderate_post(uuid, text, text[]), public.delete_post(uuid),
  public.toggle_like(uuid), public.react_post(uuid, text), public.add_comment(uuid, text, uuid), public.delete_comment(uuid),
  public.report_content(text, uuid, text), public.block_user(uuid), public.unblock_user(uuid), public.get_my_blocks(),
  public.set_auto_post_prefs(jsonb), public.get_feed(text, integer, integer), public.get_post_comments(uuid),
  public.create_guild(text, text, text, jsonb, text, bigint), public.update_guild(uuid, text, jsonb, text, bigint),
  public.join_guild(uuid), public.request_join(uuid, text), public.cancel_join_request(uuid),
  public.decide_join_request(uuid, uuid, boolean), public.leave_guild(), public.set_guild_role(uuid, uuid, text),
  public.remove_guild_member(uuid, uuid), public.get_grove_standings(integer), public.get_grove(text),
  public.start_conversation(uuid), public.send_message(uuid, text, uuid), public.edit_message(uuid, text),
  public.delete_message(uuid), public.react_message(uuid, text), public.respond_message_request(uuid, boolean),
  public.mark_conversation_read(uuid), public.get_my_conversations(), public.get_thread(uuid, timestamptz, integer),
  public.search_messages(text),
  public.create_duel(uuid, public.task_category, integer, bigint, text), public.accept_duel(uuid), public.decline_duel(uuid),
  public.cancel_duel(uuid), public.settle_duel(uuid), public.get_duels(), public.get_world_events(), public.get_discover(),
  public.can_use_conv_topic(text)
  from public, anon;

-- Signed-in actions and reads; each resolves the caller from auth.uid().
grant execute on function
  public.create_post(text, text, uuid), public.delete_post(uuid),
  public.toggle_like(uuid), public.react_post(uuid, text), public.add_comment(uuid, text, uuid), public.delete_comment(uuid),
  public.report_content(text, uuid, text), public.block_user(uuid), public.unblock_user(uuid), public.get_my_blocks(),
  public.set_auto_post_prefs(jsonb), public.get_feed(text, integer, integer), public.get_post_comments(uuid),
  public.create_guild(text, text, text, jsonb, text, bigint), public.update_guild(uuid, text, jsonb, text, bigint),
  public.join_guild(uuid), public.request_join(uuid, text), public.cancel_join_request(uuid),
  public.decide_join_request(uuid, uuid, boolean), public.leave_guild(), public.set_guild_role(uuid, uuid, text),
  public.remove_guild_member(uuid, uuid), public.get_grove_standings(integer), public.get_grove(text),
  public.start_conversation(uuid), public.send_message(uuid, text, uuid), public.edit_message(uuid, text),
  public.delete_message(uuid), public.react_message(uuid, text), public.respond_message_request(uuid, boolean),
  public.mark_conversation_read(uuid), public.get_my_conversations(), public.get_thread(uuid, timestamptz, integer),
  public.search_messages(text),
  public.create_duel(uuid, public.task_category, integer, bigint, text), public.accept_duel(uuid), public.decline_duel(uuid),
  public.cancel_duel(uuid), public.settle_duel(uuid), public.get_duels(), public.get_world_events(), public.get_discover()
  to authenticated;

-- Used by the realtime.messages policies, so the joining role must run it.
grant execute on function public.can_use_conv_topic(text) to authenticated;

-- The moderation verdict: moderators via the admin queue (checked inside),
-- and the server's moderation pass through the service role.
grant execute on function public.moderate_post(uuid, text, text[]) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.moderate_post(uuid, text, text[]), public.job_settle_duels(), public.job_settle_world_events() to service_role';
  end if;
end $$;
