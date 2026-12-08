-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1500 · settings, privacy-aware profiles, wellbeing, deletion
-- Spec §6.1, §18, §20.2.
--
-- Clients may UPDATE only the profile columns granted in 1000 (display_name,
-- avatar_url, bio, country, timezone, settings, home_lat, home_lon).
-- Everything else a Settings page changes goes through these functions:
--   update_my_settings(jsonb)            validated deep merge into settings
--   update_my_preferences(text[], …)     interests, daily goal, companion
--   set_self_exclusion(text, text)       Arena break; extend only, never shorten
--   request_account_deletion(text)       soft delete, 30-day grace
--   cancel_account_deletion()            restore within the grace period
--   get_public_profile(text)             the trophy case, honouring privacy
--
-- All SECURITY DEFINER with search_path = '' and schema-qualified names; each
-- acts on auth.uid()'s own row only. Account deletion is a soft delete:
-- RLS (profiles_read) and the leaderboard functions already hide rows with
-- deleted_at set. The purge after 30 days is a separate job — note that the
-- append-only trigger on ledger_entries blocks a cascading hard delete, so
-- that job must anonymise the profile rather than delete auth.users outright.
-- ════════════════════════════════════════════════════════════════════════

-- ── Deep merge: object into object; any other value replaces ────────────
-- Mirrors deepMerge() in lib/settings/defaults.ts, so the client's
-- optimistic state and the stored document always agree.
create or replace function public.jsonb_deep_merge(a jsonb, b jsonb)
returns jsonb language plpgsql immutable parallel safe set search_path = '' as $$
declare
  k text;
  v jsonb;
  result jsonb;
begin
  if b is null then return a; end if;
  if a is null or jsonb_typeof(a) <> 'object' or jsonb_typeof(b) <> 'object' then return b; end if;
  result := a;
  for k, v in select e.key, e.value from jsonb_each(b) e loop
    if jsonb_typeof(result -> k) = 'object' and jsonb_typeof(v) = 'object' then
      result := result || jsonb_build_object(k, public.jsonb_deep_merge(result -> k, v));
    else
      result := result || jsonb_build_object(k, v);
    end if;
  end loop;
  return result;
end;
$$;

-- ── Settings (§18) ──────────────────────────────────────────────────────
-- A validated deep merge: concurrent toggles from two tabs each change only
-- their own leaf instead of overwriting the whole document. The vocabulary
-- matches settingsPatchSchema in lib/settings/schema.ts; keys written by
-- other features are preserved because the merge never removes anything.
create or replace function public.update_my_settings(p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  k text;
  v jsonb;
  k2 text;
  v2 jsonb;
  k3 text;
  v3 jsonb;
  v_settings jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'invalid_setting:patch' using errcode = '22023';
  end if;
  if octet_length(p_patch::text) > 4096 then
    raise exception 'settings_too_large' using errcode = '22023';
  end if;

  for k, v in select e.key, e.value from jsonb_each(p_patch) e loop
    if k = 'motion' then
      if jsonb_typeof(v) <> 'string' or (v #>> '{}') not in ('system', 'reduced') then
        raise exception 'invalid_setting:motion' using errcode = '22023';
      end if;
      continue;
    end if;
    if k not in ('privacy', 'notifications', 'graphics', 'arena') or jsonb_typeof(v) <> 'object' then
      raise exception 'invalid_setting:%', k using errcode = '22023';
    end if;

    for k2, v2 in select e.key, e.value from jsonb_each(v) e loop
      if k = 'privacy' then
        if not ((k2 = 'visibility' and jsonb_typeof(v2) = 'string' and (v2 #>> '{}') in ('public', 'followers', 'private'))
             or (k2 in ('leaderboard', 'locationLight') and jsonb_typeof(v2) = 'boolean')) then
          raise exception 'invalid_setting:privacy.%', k2 using errcode = '22023';
        end if;
      elsif k = 'graphics' then
        if not (k2 = 'no3d' and jsonb_typeof(v2) = 'boolean') then
          raise exception 'invalid_setting:graphics.%', k2 using errcode = '22023';
        end if;
      elsif k = 'arena' then
        -- Session reminders: §20.2 sets an hour as the longest gap.
        if not (k2 = 'sessionReminderMinutes' and jsonb_typeof(v2) = 'number' and v2::text in ('15', '30', '45', '60')) then
          raise exception 'invalid_setting:arena.%', k2 using errcode = '22023';
        end if;
      else
        if k2 not in ('task', 'streak', 'leaderboard', 'social', 'arena', 'event', 'system') or jsonb_typeof(v2) <> 'object' then
          raise exception 'invalid_setting:notifications.%', k2 using errcode = '22023';
        end if;
        for k3, v3 in select e.key, e.value from jsonb_each(v2) e loop
          if k3 not in ('inApp', 'email', 'push') or jsonb_typeof(v3) <> 'boolean' then
            raise exception 'invalid_setting:notifications.%.%', k2, k3 using errcode = '22023';
          end if;
          -- Account and security notices cannot be switched off in-app or by email.
          if k2 = 'system' and k3 in ('inApp', 'email') and v3 = 'false'::jsonb then
            raise exception 'system_notices_required' using errcode = '22023';
          end if;
        end loop;
      end if;
    end loop;
  end loop;

  update public.profiles
     set settings = public.jsonb_deep_merge(coalesce(settings, '{}'::jsonb), p_patch)
   where id = v_uid
  returning settings into v_settings;
  if not found then raise exception 'profile_not_found' using errcode = 'P0002'; end if;
  return v_settings;
end;
$$;

-- ── Preferences that are not client-writable columns ────────────────────
-- interests and daily_goal drive task assignment (§11.2); the companion
-- lives in `equipped`, which equip_item() deliberately does not cover
-- (companions are free starters). No Spark moves here.
create or replace function public.update_my_preferences(p_interests text[], p_daily_goal smallint, p_companion text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_interests public.task_category[];
  p public.profiles;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_daily_goal is null or p_daily_goal not in (1, 3, 6) then raise exception 'invalid_goal' using errcode = '22023'; end if;
  if p_companion is null or p_companion not in ('fern', 'rill', 'volt', 'lumen') then
    raise exception 'invalid_companion' using errcode = '22023';
  end if;
  if p_interests is null or cardinality(p_interests) = 0 or cardinality(p_interests) > 16 then
    raise exception 'pick_an_interest' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_interests) x
              where x is null or x not in (select unnest(enum_range(null::public.task_category))::text)) then
    raise exception 'invalid_interest' using errcode = '22023';
  end if;
  select array_agg(distinct x::public.task_category) into v_interests from unnest(p_interests) x;

  update public.profiles
     set interests = v_interests,
         daily_goal = p_daily_goal,
         equipped = coalesce(equipped, '{}'::jsonb) || jsonb_build_object('companion', p_companion)
   where id = v_uid
  returning * into p;
  if not found then raise exception 'profile_not_found' using errcode = 'P0002'; end if;

  return jsonb_build_object('interests', to_jsonb(p.interests), 'daily_goal', p.daily_goal, 'companion', p.equipped ->> 'companion');
end;
$$;

-- ── Arena self-exclusion (§20.2) ────────────────────────────────────────
-- Takes effect immediately. An exclusion can be extended, never shortened
-- or lifted early; 'permanent' is stored as 'infinity'. The typed phrase
-- matches EXCLUSION_CONFIRM_PHRASE in lib/settings/schema.ts. Arena entry
-- points must refuse play while self_excluded_until > now().
create or replace function public.set_self_exclusion(p_period text, p_confirm text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_new timestamptz;
  v_cur timestamptz;
  v_tz text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if lower(trim(coalesce(p_confirm, ''))) <> 'exclude me' then
    raise exception 'confirmation_mismatch' using errcode = '22023';
  end if;
  v_new := case p_period
    when '24h' then now() + interval '24 hours'
    when '7d' then now() + interval '7 days'
    when '30d' then now() + interval '30 days'
    when 'permanent' then 'infinity'::timestamptz
  end;
  if v_new is null then raise exception 'invalid_period' using errcode = '22023'; end if;

  select self_excluded_until, timezone into v_cur, v_tz from public.profiles where id = v_uid for update;
  if not found then raise exception 'profile_not_found' using errcode = 'P0002'; end if;
  if v_cur is not null and v_cur > v_new then
    raise exception 'self_exclusion_cannot_shorten' using errcode = 'P0001',
      detail = case when v_cur = 'infinity'::timestamptz then 'permanent' else v_cur::text end;
  end if;

  update public.profiles set self_excluded_until = v_new where id = v_uid;

  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then v_tz := 'UTC'; end if;
  insert into public.notifications (user_id, kind, title, body, data)
  values (
    v_uid, 'arena',
    case when p_period = 'permanent' then 'Arena closed on this account' else 'Arena paused' end,
    case when p_period = 'permanent'
         then 'You closed the Arena permanently. Tasks, learning and rewards work as before.'
         else 'You chose a break from the Arena. It reopens on '
              || to_char(v_new at time zone v_tz, 'FMDD FMMonth YYYY "at" HH24:MI') || '.'
    end,
    jsonb_build_object('href', '/settings#wellbeing')
  );
  return v_new;
end;
$$;

-- ── Account deletion with a 30-day grace period (§18, §6.3) ─────────────
-- The typed confirmation is the account's own username.
create or replace function public.request_account_deletion(p_confirm text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_username text;
  v_deleted timestamptz;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select username::text into v_username from public.profiles where id = v_uid for update;
  if not found then raise exception 'profile_not_found' using errcode = 'P0002'; end if;
  if lower(trim(coalesce(p_confirm, ''))) <> lower(v_username) then
    raise exception 'confirmation_mismatch' using errcode = '22023';
  end if;
  -- Idempotent: a second request keeps the original date.
  update public.profiles set deleted_at = coalesce(deleted_at, now()) where id = v_uid
  returning deleted_at into v_deleted;
  return v_deleted;
end;
$$;

create or replace function public.cancel_account_deletion()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_deleted timestamptz;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select deleted_at into v_deleted from public.profiles where id = v_uid for update;
  if not found or v_deleted is null then raise exception 'nothing_to_cancel' using errcode = 'P0001'; end if;
  if v_deleted <= now() - interval '30 days' then raise exception 'grace_period_over' using errcode = 'P0001'; end if;
  update public.profiles set deleted_at = null where id = v_uid;
  return true;
end;
$$;

-- ── Public profile (§18) ────────────────────────────────────────────────
-- One round trip for the trophy case, with privacy applied in the database:
--   · deleted, banned and shadow-banned accounts are invisible to others
--   · a block in either direction hides the profile completely (§17)
--   · 'private' and (for non-followers) 'followers' return identity only
--   · country appears only when the owner shares their location light
-- Recent actions never include proof photos or AI verdicts.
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

-- ── Grants ──────────────────────────────────────────────────────────────
-- 1000 removed the default EXECUTE for new functions; grant deliberately.
revoke all on function public.jsonb_deep_merge(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.update_my_settings(jsonb), public.update_my_preferences(text[], smallint, text),
                       public.set_self_exclusion(text, text), public.request_account_deletion(text),
                       public.cancel_account_deletion(), public.get_public_profile(text)
  from public, anon;
grant execute on function public.update_my_settings(jsonb), public.update_my_preferences(text[], smallint, text),
                          public.set_self_exclusion(text, text), public.request_account_deletion(text),
                          public.cancel_account_deletion()
  to authenticated;
-- Public profiles are public (§6.1); the function applies the privacy rules itself.
grant execute on function public.get_public_profile(text) to anon, authenticated;
