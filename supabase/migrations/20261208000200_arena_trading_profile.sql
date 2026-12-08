-- Arena trading floor + public-profile media (banner uploads, impact calendar).
--
-- 1. markets gains the asset classes the trading cards present (forex, metals,
--    Indian equities/indices, crypto) with oracle parameters scaled to each
--    class's real-world volatility.
-- 2. profiles gains banner_url plus a guarded RPC for the two media slots, and
--    storage gets a public `banners` bucket scoped to the owner's folder.
-- 3. get_public_profile exposes banner_url; profile_impact serves the
--    GitHub-style activity calendar (verified tasks, bets, lessons, posts,
--    trades) without leaking a private profile's activity.

-- ── 1. Trading markets ──────────────────────────────────────────────────

alter table public.markets drop constraint if exists markets_kind_check;
alter table public.markets
  add constraint markets_kind_check check (kind in ('index', 'event', 'forex', 'metal', 'equity', 'crypto'));

insert into public.markets (symbol, name, kind, description, price, prev_price, volatility, oracle_config) values
  ('EURUSD', 'Euro / US Dollar', 'forex', 'The world''s most traded pair — the cleanest read on dollar strength.', 1.08500000, 1.08500000, 0.003500, '{"kappa":0.25,"mu":1.085,"sigma":0.02,"jump_prob":0.0004,"jump_scale":0.0012}'),
  ('GBPUSD', 'British Pound / US Dollar', 'forex', 'Cable: sterling against the dollar, wider ranges than the euro.', 1.27400000, 1.27400000, 0.004200, '{"kappa":0.22,"mu":1.274,"sigma":0.024,"jump_prob":0.0005,"jump_scale":0.0015}'),
  ('USDJPY', 'US Dollar / Japanese Yen', 'forex', 'The carry-trade pair — quiet for weeks, then sudden gaps.', 152.40000000, 152.40000000, 0.004800, '{"kappa":0.18,"mu":152.4,"sigma":0.022,"jump_prob":0.0007,"jump_scale":0.002}'),
  ('USDINR', 'US Dollar / Indian Rupee', 'forex', 'Rupee against the dollar, managed within a policy band.', 83.42000000, 83.42000000, 0.002200, '{"kappa":0.3,"mu":83.42,"sigma":0.012,"jump_prob":0.0002,"jump_scale":0.0008}'),
  ('XAUUSD', 'Gold Spot', 'metal', 'Gold in dollars — the hedge every portfolio reaches for first.', 2385.50000000, 2385.50000000, 0.006500, '{"kappa":0.12,"mu":2385.5,"sigma":0.035,"jump_prob":0.0006,"jump_scale":0.002}'),
  ('XAGUSD', 'Silver Spot', 'metal', 'Silver: gold''s high-beta cousin, industrial demand on top.', 29.42000000, 29.42000000, 0.009500, '{"kappa":0.1,"mu":29.42,"sigma":0.05,"jump_prob":0.0008,"jump_scale":0.003}'),
  ('NIFTY50', 'Nifty 50', 'equity', 'India''s benchmark index — fifty large caps in one line.', 24852.30000000, 24852.30000000, 0.007000, '{"kappa":0.15,"mu":24852.3,"sigma":0.032,"jump_prob":0.0005,"jump_scale":0.002}'),
  ('BANKNIFTY', 'Bank Nifty', 'equity', 'The banking index — higher beta than the headline Nifty.', 53210.75000000, 53210.75000000, 0.009000, '{"kappa":0.14,"mu":53210.75,"sigma":0.04,"jump_prob":0.0006,"jump_scale":0.0025}'),
  ('RELIANCE', 'Reliance Industries', 'equity', 'India''s largest listed company by revenue.', 2938.40000000, 2938.40000000, 0.010000, '{"kappa":0.16,"mu":2938.4,"sigma":0.045,"jump_prob":0.0008,"jump_scale":0.003}'),
  ('TCS', 'Tata Consultancy Services', 'equity', 'The IT bellwether — earnings moves land in single candles.', 4102.60000000, 4102.60000000, 0.009500, '{"kappa":0.16,"mu":4102.6,"sigma":0.042,"jump_prob":0.0007,"jump_scale":0.003}'),
  ('HDFCBANK', 'HDFC Bank', 'equity', 'India''s largest private bank.', 1684.25000000, 1684.25000000, 0.009000, '{"kappa":0.18,"mu":1684.25,"sigma":0.04,"jump_prob":0.0006,"jump_scale":0.0025}'),
  ('BTCUSD', 'Bitcoin', 'crypto', 'The market''s risk barometer, trading around the clock.', 96420.00000000, 96420.00000000, 0.025000, '{"kappa":0.06,"mu":96420,"sigma":0.12,"jump_prob":0.0015,"jump_scale":0.006}'),
  ('ETHUSD', 'Ethereum', 'crypto', 'The smart-contract chain''s native asset.', 3418.80000000, 3418.80000000, 0.030000, '{"kappa":0.06,"mu":3418.8,"sigma":0.14,"jump_prob":0.0018,"jump_scale":0.007}'),
  ('SOLUSD', 'Solana', 'crypto', 'High-throughput chain with the widest swings of the three.', 214.60000000, 214.60000000, 0.038000, '{"kappa":0.05,"mu":214.6,"sigma":0.18,"jump_prob":0.0022,"jump_scale":0.009}')
on conflict (symbol) do update
  set name = excluded.name, kind = excluded.kind, description = excluded.description, enabled = true;

-- ── 2. Profile media ────────────────────────────────────────────────────

alter table public.profiles add column if not exists banner_url text;

alter table public.profiles drop constraint if exists profiles_avatar_url_check;
alter table public.profiles
  add constraint profiles_avatar_url_check check (
    avatar_url is null or (char_length(avatar_url) <= 500 and avatar_url like 'https://%')
  );
alter table public.profiles drop constraint if exists profiles_banner_url_check;
alter table public.profiles
  add constraint profiles_banner_url_check check (
    banner_url is null or (char_length(banner_url) <= 500 and banner_url like 'https://%')
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('banners', 'banners', true, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists banners_read on storage.objects;
create policy banners_read on storage.objects for select to anon, authenticated using (bucket_id = 'banners');
drop policy if exists banners_write_own on storage.objects;
create policy banners_write_own on storage.objects for insert to authenticated
  with check (bucket_id = 'banners' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists banners_update_own on storage.objects;
create policy banners_update_own on storage.objects for update to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists banners_delete_own on storage.objects;
create policy banners_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = (select auth.uid())::text);

/**
 * Writes the two media slots. A URL must be https and live under the caller's
 * own storage folder, so nobody can point their profile at someone else's
 * object — or at an arbitrary remote image. Null clears the slot.
 */
create or replace function public.update_my_media(p_avatar_url text default null, p_banner_url text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_avatar text := nullif(btrim(coalesce(p_avatar_url, '')), '');
  v_banner text := nullif(btrim(coalesce(p_banner_url, '')), '');
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  if v_avatar is not null and (
       v_avatar not like 'https://%'
       or char_length(v_avatar) > 500
       or position('/avatars/' || v_uid::text || '/' in v_avatar) = 0
     ) then
    raise exception 'invalid_avatar_url';
  end if;

  if v_banner is not null and (
       v_banner not like 'https://%'
       or char_length(v_banner) > 500
       or position('/banners/' || v_uid::text || '/' in v_banner) = 0
     ) then
    raise exception 'invalid_banner_url';
  end if;

  update public.profiles set avatar_url = v_avatar, banner_url = v_banner where id = v_uid;
  return jsonb_build_object('avatar_url', v_avatar, 'banner_url', v_banner);
end;
$$;

revoke all on function public.update_my_media(text, text) from public, anon;
grant execute on function public.update_my_media(text, text) to authenticated;

-- ── 3. Public profile: banner_url in the identity block ─────────────────

create or replace function public.get_public_profile(p_username text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_viewer uuid := auth.uid();
  v_name text := lower(trim(coalesce(p_username, '')));
  p public.profiles;
  v_self boolean;
  v_following boolean;
  v_visibility text;
  v_identity jsonb;
  v_cosmetics jsonb;
begin
  if v_name !~ '^[a-z][a-z0-9_]{2,19}$' then return null; end if;
  select * into p from public.profiles pr where pr.username operator(extensions.=) v_name::extensions.citext;
  if not found then return null; end if;

  v_self := v_viewer is not null and p.id = v_viewer;
  if not v_self and (p.deleted_at is not null or p.shadow_banned or coalesce(p.banned_until > now(), false)) then
    return null;
  end if;
  if not v_self and v_viewer is not null and public.is_blocked_between(p.id, v_viewer) then
    return null;
  end if;

  v_visibility := coalesce(p.settings #>> '{privacy,visibility}', 'public');
  if v_visibility not in ('public', 'followers', 'private') then v_visibility := 'public'; end if;
  v_following := v_viewer is not null and exists (
    select 1 from public.follows f where f.follower_id = v_viewer and f.following_id = p.id);

  -- Equipped cosmetics resolved from the catalogue. Only uuid values are
  -- item references (equipped.companion is a plain id); the CASE guards the cast.
  select coalesce(jsonb_object_agg(r.type::text, jsonb_build_object('name', r.name, 'rarity', r.rarity, 'data', r.data)), '{}'::jsonb)
    into v_cosmetics
    from jsonb_each_text(coalesce(p.equipped, '{}'::jsonb)) e(slot, item)
    join public.reward_items r
      on r.id = case when e.slot in ('frame', 'banner', 'nameplate', 'title')
                      and e.item ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     then e.item::uuid end
     and r.type::text = e.slot;

  v_identity := jsonb_build_object(
    'username', p.username::text,
    'display_name', coalesce(nullif(trim(p.display_name), ''), p.username::text),
    'avatar_url', p.avatar_url,
    'banner_url', p.banner_url,
    'tier', p.tier,
    'prestige', p.prestige,
    'companion', p.equipped ->> 'companion',
    'cosmetics', v_cosmetics
  );

  if not v_self and (v_visibility = 'private' or (v_visibility = 'followers' and not v_following)) then
    return jsonb_build_object(
      'restricted', true,
      'reason', v_visibility,
      'identity', v_identity,
      'viewer', jsonb_build_object('is_self', false, 'is_following', v_following)
    );
  end if;

  return jsonb_build_object(
    'restricted', false,
    'identity', v_identity,
    'viewer', jsonb_build_object('is_self', v_self, 'is_following', v_following),
    'visibility', v_visibility,
    'bio', coalesce(p.bio, ''),
    'lifetime_points', p.lifetime_points,
    'streak_current', p.streak_current,
    'streak_best', p.streak_best,
    'joined_at', p.created_at,
    'country', case when p.settings #> '{privacy,locationLight}' = 'true'::jsonb then p.country end,
    'guild', (select jsonb_build_object('slug', g.slug, 'name', g.name)
                from public.guild_members m join public.guilds g on g.id = m.guild_id
               where m.user_id = p.id
               order by m.joined_at desc limit 1),
    'stats', jsonb_build_object(
      'tasks_verified', (select count(*) from public.user_tasks u where u.user_id = p.id and u.state = 'verified'),
      'co2_grams', (select coalesce(sum(t.co2_grams), 0) from public.user_tasks u
                      join public.task_templates t on t.id = u.template_id
                     where u.user_id = p.id and u.state = 'verified'),
      'courses_completed', (select count(distinct c.course_id) from public.user_course_progress c
                             where c.user_id = p.id and c.lesson_id is null and c.state = 'completed'),
      'followers', (select count(*) from public.follows f where f.following_id = p.id),
      'following', (select count(*) from public.follows f where f.follower_id = p.id),
      'best_weekly_rank', (select min(le.rank) from public.leaderboard_entries le
                             join public.leaderboard_seasons s on s.id = le.season_id
                            where le.user_id = p.id and s.kind = 'weekly')
    ),
    'recent', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.verified_at desc)
        from (select u.id, t.title, t.category, t.co2_grams, u.resolved_at as verified_at
                from public.user_tasks u join public.task_templates t on t.id = u.template_id
               where u.user_id = p.id and u.state = 'verified' and u.resolved_at is not null
               order by u.resolved_at desc
               limit 6) x
    ), '[]'::jsonb),
    'achievements', coalesce((
      select jsonb_agg(jsonb_build_object(
               'slug', a.slug, 'name', a.name, 'description', a.description, 'category', a.category,
               'icon', a.icon, 'tier', a.tier, 'unlocked_at', ua.unlocked_at)
             order by a.tier, a.name)
        from public.achievements a
        left join public.user_achievements ua on ua.achievement_id = a.id and ua.user_id = p.id
       where not a.hidden or ua.unlocked_at is not null
    ), '[]'::jsonb)
  );
end;
$$;
/**
 * The profile's activity calendar: one row per day (local server date) for the
 * last p_days, split by what actually happened. Follows the same visibility
 * rules as get_public_profile, so a private garden never leaks its rhythm.
 */
create or replace function public.profile_impact(p_username text, p_days int default 182)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_viewer uuid := auth.uid();
  v_days int := greatest(30, least(365, coalesce(p_days, 182)));
  v_from date := current_date - (greatest(30, least(365, coalesce(p_days, 182))) - 1);
  p public.profiles;
  v_self boolean;
  v_vis text;
  v_following boolean;
  v_days_json jsonb;
begin
  if v_name !~ '^[a-z][a-z0-9_]{2,19}$' then return null; end if;
  select * into p from public.profiles pr where pr.username operator(extensions.=) v_name::extensions.citext;
  if not found then return null; end if;

  v_self := v_viewer is not null and p.id = v_viewer;
  v_vis := coalesce(p.settings #>> '{privacy,visibility}', 'public');
  v_following := v_viewer is not null and exists (
    select 1 from public.follows f where f.follower_id = v_viewer and f.following_id = p.id);

  if not v_self and (
       p.deleted_at is not null or p.shadow_banned or coalesce(p.banned_until > now(), false)
       or v_vis = 'private' or (v_vis = 'followers' and not v_following)
     ) then
    return jsonb_build_object('restricted', true);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'date', to_char(d.day::date, 'YYYY-MM-DD'),
           'tasks', coalesce(t.n, 0),
           'bets', coalesce(b.n, 0),
           'lessons', coalesce(l.n, 0),
           'posts', coalesce(po.n, 0),
           'trades', coalesce(tr.n, 0)
         ) order by d.day), '[]'::jsonb)
    into v_days_json
    from generate_series(v_from::timestamp, current_date::timestamp, interval '1 day') d(day)
    left join (
      select u.resolved_at::date as day, count(*) as n
        from public.user_tasks u
       where u.user_id = p.id and u.state = 'verified' and u.resolved_at >= v_from
       group by 1) t on t.day = d.day::date
    left join (
      select c.created_at::date as day, count(*) as n
        from public.casino_bets c
       where c.user_id = p.id and c.created_at >= v_from
       group by 1) b on b.day = d.day::date
    left join (
      select cp.completed_at::date as day, count(*) as n
        from public.user_course_progress cp
       where cp.user_id = p.id and cp.state = 'completed' and cp.lesson_id is not null
         and cp.completed_at >= v_from
       group by 1) l on l.day = d.day::date
    left join (
      select po.created_at::date as day, count(*) as n
        from public.posts po
       where po.author_id = p.id and po.deleted_at is null and po.created_at >= v_from
       group by 1) po on po.day = d.day::date
    left join (
      select pp.opened_at::date as day, count(*) as n
        from public.perp_positions pp
       where pp.user_id = p.id and pp.opened_at >= v_from
       group by 1) tr on tr.day = d.day::date;

  return jsonb_build_object(
    'restricted', false,
    'from', to_char(v_from, 'YYYY-MM-DD'),
    'to', to_char(current_date, 'YYYY-MM-DD'),
    'days', v_days_json
  );
end;
$$;

revoke all on function public.profile_impact(text, int) from public, anon;
grant execute on function public.profile_impact(text, int) to authenticated, anon;
