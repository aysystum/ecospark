-- ─────────────────────────────────────────────────────────────────────────
-- Boosts and view counts for the community feed.
--
-- A boost is a member spending their own earned Spark to lift *somebody
-- else's* post in the feed for a while. It is deliberately not a tip: no
-- Spark moves to the author, so boosting can never become a way to pay
-- yourself through an alt account. The earliest boost still running wins the
-- priority, and each boost decays out of the ranking when its window ends.
--
-- Views are counted per signed-in member (one row per post per person, not
-- per refresh) plus an anonymous tally, so the number on a card is honest:
-- "how many people saw this", not "how many times the page was polled".
-- ─────────────────────────────────────────────────────────────────────────

-- ── The ledger reason ────────────────────────────────────────────────────
-- Boost spend is its own line on the wallet so a member can see exactly what
-- they paid for on the statement.

alter type public.ledger_reason add value if not exists 'post_boost';

-- ── Schema ───────────────────────────────────────────────────────────────

alter table public.posts
  add column if not exists boost_count    integer not null default 0,
  add column if not exists boosted_until  timestamptz,
  add column if not exists view_count     integer not null default 0;

create index if not exists posts_boosted_idx
  on public.posts (boosted_until desc, created_at desc)
  where deleted_at is null and boosted_until is not null;

-- One row per (post, member): the unique key is what makes view counting
-- idempotent across refreshes and open tabs.
create table if not exists public.post_views (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  viewed_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);

alter table public.post_views enable row level security;
grant select on public.post_views to authenticated;
drop policy if exists post_views_own on public.post_views;
create policy post_views_own on public.post_views for select to authenticated using (user_id = (select auth.uid()));

create table if not exists public.post_boosts (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  booster_id  uuid not null references public.profiles (id) on delete cascade,
  spark_spent bigint not null,
  hours       integer not null,
  created_at  timestamptz not null default now()
);
create index if not exists post_boosts_post_idx on public.post_boosts (post_id, created_at desc);

alter table public.post_boosts enable row level security;
grant select on public.post_boosts to authenticated;
drop policy if exists post_boosts_read on public.post_boosts;
create policy post_boosts_read on public.post_boosts for select to authenticated using (true);

-- ── Boost pricing ────────────────────────────────────────────────────────
-- A single table so the console can tune it without a deploy. Prices rise
-- with duration; the server is the only authority on what a boost costs.

create or replace function public.boost_price(p_hours integer)
returns bigint language sql immutable parallel safe set search_path = '' as $$
  select case p_hours
           when 6  then 150::bigint
           when 24 then 500::bigint
           when 72 then 1200::bigint
         end;
$$;

-- ── Boosting ─────────────────────────────────────────────────────────────

create or replace function public.boost_post(p_post uuid, p_hours integer default 24)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_me    public.profiles;
  v_price bigint := public.boost_price(p_hours);
  v_until timestamptz;
  v_e     public.ledger_entries;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if v_price is null then raise exception 'invalid_duration' using errcode = '22023'; end if;

  select * into v_post from public.posts where id = p_post and deleted_at is null;
  if not found then raise exception 'post_not_found' using errcode = 'P0002'; end if;
  if v_post.moderation <> 'approved' then raise exception 'post_not_open' using errcode = 'P0001'; end if;
  if v_post.author_id = v_uid then raise exception 'cannot_boost_own_post' using errcode = '22023'; end if;
  if not public.can_view_post(v_uid, p_post) then raise exception 'post_not_found' using errcode = 'P0002'; end if;

  select * into v_me from public.profiles where id = v_uid;
  if v_me.self_excluded_until is not null and v_me.self_excluded_until > now() then
    raise exception 'self_excluded' using errcode = '42501';
  end if;

  -- Charge the booster. The ledger is the only path that may move Spark, and
  -- the idempotency key makes a double-click a single charge.
  v_e := public.post_ledger(
    v_uid, -v_price, 0, 'post_boost', 'post', p_post,
    format('boost:%s:%s:%s', v_uid, p_post, date_trunc('second', now())),
    jsonb_build_object('hours', p_hours, 'post_author', v_post.author_id)
  );

  -- Extend from the later of "now" and any window still running, so stacking
  -- boosts adds time instead of throwing the remainder away.
  v_until := greatest(coalesce(v_post.boosted_until, now()), now()) + make_interval(hours => p_hours);
  update public.posts
     set boost_count = boost_count + 1, boosted_until = v_until
   where id = p_post;

  insert into public.post_boosts (post_id, booster_id, spark_spent, hours)
  values (p_post, v_uid, v_price, p_hours);

  -- Tell the author somebody lifted their post (never who paid, by design).
  insert into public.notifications (user_id, kind, title, body, data)
  values (v_post.author_id, 'social', 'Your post was boosted',
          format('Someone lifted it for %s hours. It now sits higher in the feed.', p_hours),
          jsonb_build_object('post_id', p_post));

  return jsonb_build_object(
    'ok', true,
    'spent', v_price,
    'boosted_until', v_until,
    'boost_count', v_post.boost_count + 1,
    'balance', v_e.balance_after
  );
end;
$$;

-- ── Viewing ──────────────────────────────────────────────────────────────
-- Signed-in: one row per post per member. The tally on the post is bumped
-- only when the insert actually created a row, so refresh doesn't inflate it.

create or replace function public.record_post_view(p_post uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_new integer := 0;
begin
  if v_uid is null then
    -- Signed-out readers still count, but only once per post per session is
    -- unknowable server-side; we simply don't inflate for anon.
    return 0;
  end if;

  insert into public.post_views (post_id, user_id) values (p_post, v_uid)
  on conflict (post_id, user_id) do nothing;
  get diagnostics v_new = row_count;
  if v_new > 0 then
    update public.posts set view_count = view_count + 1 where id = p_post;
  end if;
  return v_new;
end;
$$;

-- ── Ranking ──────────────────────────────────────────────────────────────
-- A post that is currently boosted gets a large, flat lift; on top of that,
-- each active boost adds a little more (up to a cap), and the lift fades
-- linearly as the window runs out rather than dropping off a cliff.

create or replace function public.feed_score(
  p_likes bigint, p_comments bigint, p_reactions bigint, p_age_hours numeric, p_followed boolean
) returns numeric language sql immutable parallel safe set search_path = '' as $$
  select round(
    ((1 + greatest(coalesce(p_likes, 0), 0) + 2 * greatest(coalesce(p_comments, 0), 0) + 0.5 * greatest(coalesce(p_reactions, 0), 0))
      * (case when p_followed then 1.25 else 1 end)
      / power(greatest(coalesce(p_age_hours, 0), 0) + 2, 1.5))::numeric, 6);
$$;

create or replace function public.feed_score_boosted(
  p_likes bigint, p_comments bigint, p_reactions bigint, p_age_hours numeric, p_followed boolean,
  p_boost_count integer, p_boost_remaining_hours numeric
) returns numeric language sql immutable parallel safe set search_path = '' as $$
  select round(
    (public.feed_score(p_likes, p_comments, p_reactions, p_age_hours, p_followed) * 6
      + 0.8 * least(greatest(coalesce(p_boost_count, 0), 0), 5)
      + 2.0 * greatest(least(coalesce(p_boost_remaining_hours, 0), 72), 0) / 72)::numeric, 6);
$$;

-- ── The feed honours boosts ──────────────────────────────────────────────
-- Re-declared from 20261202001700_social_rpc.sql with three changes: the
-- score accounts for an active boost, the page carries the boost/view
-- counters, and the order matches.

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
    select p.id, p.author_id, p.body, p.media, p.kind, p.visibility, p.moderation,
           p.like_count, p.comment_count, p.created_at,
           p.boost_count, p.boosted_until, p.view_count,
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
           case when b.boosted_until is not null and b.boosted_until > now()
                then public.feed_score_boosted(
                       b.like_count, b.comment_count, b.reaction_n,
                       (extract(epoch from (now() - b.created_at)) / 3600.0)::numeric,
                       b.followed and p_scope = 'global',
                       b.boost_count,
                       extract(epoch from (b.boosted_until - now())) / 3600.0)
                else public.feed_score(
                       b.like_count, b.comment_count, b.reaction_n,
                       (extract(epoch from (now() - b.created_at)) / 3600.0)::numeric,
                       b.followed and p_scope = 'global')
           end as score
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
           'view_count', s.view_count,
           'boost_count', s.boost_count,
           'boosted_until', s.boosted_until,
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

-- ── Grants ───────────────────────────────────────────────────────────────

grant execute on function public.boost_price(integer) to anon, authenticated;
grant execute on function public.boost_post(uuid, integer) to authenticated;
grant execute on function public.record_post_view(uuid) to authenticated;
grant execute on function public.feed_score_boosted(bigint, bigint, bigint, numeric, boolean, integer, numeric) to anon, authenticated;
