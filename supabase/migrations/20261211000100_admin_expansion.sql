-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 12110000 · admin expansion + self-refilling task line
--
-- Three jobs:
--   1. The staff console saw users only through a search box — it now gets a
--      paginated, sortable roster plus a per-user deep dive.
--   2. The console gains the controls it was missing: force-assign a task,
--      clear a day's work, set a streak, grant items, edit item prices, edit
--      case odds, edit pool templates, and broadcast a sitewide notice.
--   3. One free resubmission taught this app the wrong lesson: when a grower
--      finishes the day's line, more of the pool rolls in automatically, up
--      to a hard daily cap. The ledger stays the only money writer.
--
-- Every write re-checks app_role and appends to admin_audit_log.
-- ════════════════════════════════════════════════════════════════════════

-- ── 0. Config + audit bookkeeping ───────────────────────────────────────

insert into public.app_config (key, value, description) values
  ('daily_task_cap', '18', 'Hard ceiling on assigned (non-self) tasks per local day (§11.1)')
on conflict (key) do nothing;

create or replace function public.json_has(p jsonb, k text)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select p is not null and jsonb_typeof(p) = 'object' and p ? k;
$$;

-- The console's own audit inserts (report resolution, config/game saves from
-- the client) previously failed silently: the table carried a SELECT policy
-- and grant only. Give the console a bounded INSERT path of its own.
grant insert on public.admin_audit_log to authenticated;
create policy audit_admin_insert on public.admin_audit_log
  for insert to authenticated
  with check (public.is_admin('support') and admin_id = (select auth.uid()));

-- One write path for the audit trail; called by every RPC below.
create or replace function public.admin_audit(
  p_action text, p_target_type text, p_target_id text,
  p_before jsonb default null, p_after jsonb default null
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin('support') then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, before, after)
  values (auth.uid(), p_action, p_target_type, p_target_id, p_before, p_after);
end;
$$;

-- ── 1. The roster ────────────────────────────────────────────────────────
-- Paginated, sortable, searchable. Replaces console search-only access.
-- Runs on the staff member's JWT; nothing is granted to anonymous callers.

create or replace function public.admin_list_users(
  p_query  text default null,
  p_sort   text default 'newest',
  p_limit  int  default 25,
  p_offset int  default 0
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_rows jsonb;
  v_total int;
  v_limit int := greatest(1, least(100, coalesce(p_limit, 25)));
  v_offset int := greatest(0, coalesce(p_offset, 0));
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if not public.is_admin('support') then raise exception 'forbidden' using errcode = '42501'; end if;

  select count(*) into v_total
    from public.profiles p
   where p.deleted_at is null
     and (v_q is null or p.username::text ilike '%' || v_q || '%' or p.display_name ilike '%' || v_q || '%');

  -- Every sort branch lands in one numeric column so the CASE has a type.
  select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) into v_rows from (
    select p.id, p.username, p.display_name, p.avatar_url, p.tier,
           p.lifetime_points, p.streak_current, p.streak_best,
           p.banned_until, p.ban_reason, p.shadow_banned, p.created_at,
           coalesce(w.balance, 0)::bigint as balance,
           coalesce(w.locked, 0)::bigint  as locked,
           (select count(*) from public.user_tasks ut where ut.user_id = p.id and ut.state = 'verified') as verified_tasks,
           (select max(ut.resolved_at) from public.user_tasks ut where ut.user_id = p.id and ut.state = 'verified') as last_verified_at
      from public.profiles p
      left join public.wallets w on w.user_id = p.id
     where p.deleted_at is null
       and (v_q is null or p.username::text ilike '%' || v_q || '%' or p.display_name ilike '%' || v_q || '%')
     order by case coalesce(p_sort, 'newest')
                when 'oldest'   then extract(epoch from p.created_at)
                when 'balance'  then coalesce(w.balance, 0)::numeric
                when 'lifetime' then p.lifetime_points::numeric
                when 'streak'   then p.streak_current::numeric
                when 'banned'   then case when p.banned_until is null then 0 else extract(epoch from p.banned_until) end
                else extract(epoch from p.created_at)
              end desc
     limit v_limit offset v_offset
  ) x;

  return jsonb_build_object('rows', v_rows, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
end;
$$;

-- Per-user deep dive for the roster drawer.
create or replace function public.admin_user_overview(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.is_admin('support') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user is null then raise exception 'user_not_found' using errcode = 'P0002'; end if;

  return jsonb_build_object(
    'profile', (select row_to_json(x) from (
        select id, username, display_name, avatar_url, banner_url, bio, country, timezone,
               tier, lifetime_points, prestige, streak_current, streak_best, streak_freezes,
               referred_by, banned_until, ban_reason, shadow_banned, self_excluded_until,
               onboarded_at, created_at, last_active_date
          from public.profiles where id = p_user
      ) x),
    'wallet',   (select row_to_json(x) from (
        select coalesce(balance, 0)::bigint as balance, coalesce(locked, 0)::bigint as locked, updated_at
          from public.wallets where user_id = p_user
      ) x),
    'tasks',    (select coalesce(jsonb_object_agg(state, n), '{}'::jsonb) from (
        select state, count(*)::int as n from public.user_tasks where user_id = p_user group by state
      ) t),
    'arena24h', (select row_to_json(x) from (
        select coalesce(sum(stake), 0)::bigint as stake, coalesce(sum(payout), 0)::bigint as payout, count(*)::int as bets
          from public.casino_bets where user_id = p_user and created_at > now() - interval '24 hours'
      ) x),
    'posts',    (select count(*)::int from public.posts where author_id = p_user and deleted_at is null),
    'ledger',   (select coalesce(jsonb_agg(row_to_json(l)), '[]'::jsonb) from (
        select id, amount, reason, ref_type, metadata, created_at
          from public.ledger_entries where user_id = p_user
         order by created_at desc limit 10
      ) l),
    'inventory',(select coalesce(jsonb_agg(row_to_json(i)), '[]'::jsonb) from (
        select i.id, i.quantity, i.acquired_via, i.acquired_at, r.slug, r.name, r.rarity
          from public.user_inventory i join public.reward_items r on r.id = i.item_id
         where i.user_id = p_user order by i.acquired_at desc limit 30
      ) i),
    'viewer_is_owner', public.is_admin('owner'),
    'queried_by', v_uid
  );
end;
$$;

-- ── 2. Direct task control ───────────────────────────────────────────────

-- Put a pool task on someone's line today, bypassing cooldowns and caps.
create or replace function public.admin_force_assign_task(p_user uuid, p_template uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date;
  v_title text;
  v_inserted boolean;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  v_today := public.local_today(p_user);
  select t.title into v_title from public.task_templates t where t.id = p_template and t.status = 'active';
  if not found then raise exception 'template_not_found' using errcode = 'P0002'; end if;

  insert into public.user_tasks (user_id, template_id, assigned_on, expires_at)
  values (p_user, p_template, v_today, public.local_midnight(p_user, v_today + 1))
  on conflict (user_id, template_id, assigned_on) do nothing;
  v_inserted := found;
  if v_inserted then
    update public.task_templates set times_assigned = times_assigned + 1 where id = p_template;
    insert into public.notifications (user_id, kind, title, body)
    values (p_user, 'task', 'A new task is on your list', v_title);
  end if;

  perform public.admin_audit('task.force_assign', 'profile', p_user::text,
    jsonb_build_object('template', p_template), jsonb_build_object('assigned_day', v_today, 'inserted', v_inserted));
  return jsonb_build_object('ok', true, 'already_today', not v_inserted);
end;
$$;

-- Expire everything unfinished on someone's line for today (fresh start).
create or replace function public.admin_clear_today_tasks(p_user uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  with moved as (
    update public.user_tasks
       set state = 'expired', resolved_at = now()
     where user_id = p_user
       and assigned_on = public.local_today(p_user)
       and state in ('active', 'submitted', 'rejected')
    returning 1
  )
  select count(*) into v_n from moved;

  perform public.admin_audit('task.clear_today', 'profile', p_user::text, null, jsonb_build_object('expired', v_n));
  return v_n;
end;
$$;

-- Correct a streak by hand (support goodwill, race reconciliation).
create or replace function public.admin_set_streak(p_user uuid, p_streak int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_before int;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_streak < 0 or p_streak > 100000 then raise exception 'invalid_streak' using errcode = '22023'; end if;

  select streak_current into v_before from public.profiles where id = p_user;
  if not found then raise exception 'user_not_found' using errcode = 'P0002'; end if;

  update public.profiles
     set streak_current = p_streak,
         streak_best = greatest(streak_best, p_streak),
         last_active_date = public.local_today(p_user)
   where id = p_user;

  perform public.admin_audit('streak.set', 'profile', p_user::text,
    jsonb_build_object('before', v_before), jsonb_build_object('after', p_streak));
  return jsonb_build_object('ok', true);
end;
$$;

-- ── 3. Rewards: prices, supply gates, case odds ──────────────────────────

create or replace function public.admin_update_reward_item(p_item uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.reward_items;
  v_after jsonb;
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.reward_items where id = p_item for update;
  if not found then raise exception 'item_not_found' using errcode = 'P0002'; end if;

  if public.json_has(p_patch, 'price') then
    if p_patch ->> 'price' !~ '^[0-9]+$' or (p_patch ->> 'price')::int < 0 then
      raise exception 'invalid_price' using errcode = '22023';
    end if;
    update public.reward_items set price = (p_patch ->> 'price')::int where id = p_item;
  end if;
  if public.json_has(p_patch, 'purchasable') then
    update public.reward_items set purchasable = (p_patch ->> 'purchasable')::boolean where id = p_item;
  end if;
  if public.json_has(p_patch, 'requires_tier') then
    if p_patch ->> 'requires_tier' !~ '^[0-5]$' then raise exception 'invalid_tier' using errcode = '22023'; end if;
    update public.reward_items set requires_tier = (p_patch ->> 'requires_tier')::int where id = p_item;
  end if;
  if public.json_has(p_patch, 'supply') then
    if p_patch ->> 'supply' !~ '^[0-9]+$' then raise exception 'invalid_supply' using errcode = '22023'; end if;
    update public.reward_items set supply = (p_patch ->> 'supply')::int where id = p_item;
  end if;
  if public.json_has(p_patch, 'name') then
    if char_length(btrim(p_patch ->> 'name')) between 2 and 80 then
      update public.reward_items set name = btrim(p_patch ->> 'name') where id = p_item;
    else raise exception 'invalid_name' using errcode = '22023'; end if;
  end if;
  if public.json_has(p_patch, 'description') then
    update public.reward_items set description = btrim(coalesce(p_patch ->> 'description', '')) where id = p_item;
  end if;
  if public.json_has(p_patch, 'available_from') then
    update public.reward_items set available_from = nullif(btrim(p_patch ->> 'available_from'), '')::timestamptz where id = p_item;
  end if;
  if public.json_has(p_patch, 'available_until') then
    update public.reward_items set available_until = nullif(btrim(p_patch ->> 'available_until'), '')::timestamptz where id = p_item;
  end if;

  select to_jsonb(t.*) into v_after from public.reward_items t where t.id = p_item;
  perform public.admin_audit('reward.update', 'reward_item', p_item::text, to_jsonb(r), v_after);
  return v_after;
end;
$$;

-- Rewrite one case's drop table. Weights are relative; every item must exist.
create or replace function public.admin_update_loot_table(p_box uuid, p_entries jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e jsonb;
  v_weight int;
  v_seen int := 0;
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.reward_items where id = p_box and type = 'loot_box') then
    raise exception 'box_not_found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 or jsonb_array_length(p_entries) > 30 then
    raise exception 'invalid_entries' using errcode = '22023';
  end if;

  for e in select * from jsonb_array_elements(p_entries) loop
    if not exists (select 1 from public.reward_items where id = (e ->> 'item_id')::uuid) then
      raise exception 'entry_item_not_found' using errcode = '22023';
    end if;
    v_weight := (e ->> 'weight')::int;
    if v_weight is null or v_weight < 1 or v_weight > 100000 then raise exception 'invalid_weight' using errcode = '22023'; end if;
    if coalesce(e ->> 'rarity', '') not in ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic') then
      raise exception 'invalid_rarity' using errcode = '22023';
    end if;
    v_seen := v_seen + 1;
  end loop;

  insert into public.loot_box_tables (box_item_id, entries)
  values (p_box, p_entries)
  on conflict (box_item_id) do update set entries = excluded.entries;

  perform public.admin_audit('reward.loot_table', 'reward_item', p_box::text, null, jsonb_build_object('entries', v_seen));
  return jsonb_build_object('ok', true, 'entries', v_seen);
end;
$$;

-- Hand someone a cosmetic (or a stack of one), free, no ledger movement.
create or replace function public.admin_grant_item(p_user uuid, p_item uuid, p_quantity int default 1)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_qty int := greatest(1, least(99, coalesce(p_quantity, 1)));
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  select name into v_name from public.reward_items where id = p_item;
  if not found then raise exception 'item_not_found' using errcode = 'P0002'; end if;

  insert into public.user_inventory (user_id, item_id, acquired_via, quantity)
  values (p_user, p_item, 'grant', v_qty)
  on conflict (user_id, item_id) do update set quantity = user_inventory.quantity + excluded.quantity;

  insert into public.notifications (user_id, kind, title, body)
  values (p_user, 'reward', 'A gift from the team', format('%s was added to your locker.', v_name));

  perform public.admin_audit('reward.grant_item', 'profile', p_user::text,
    null, jsonb_build_object('item', p_item, 'name', v_name, 'quantity', v_qty));
  return jsonb_build_object('ok', true);
end;
$$;

-- ── 4. Pool templates: edit, retire, revive ──────────────────────────────
-- The pool is the shared curriculum, so `pool_seq` is deliberately not
-- editable here: moving one task would reorder everyone's line.

create or replace function public.admin_update_template(p_template uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.task_templates;
  v_after jsonb;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.task_templates where id = p_template for update;
  if not found then raise exception 'template_not_found' using errcode = 'P0002'; end if;

  if public.json_has(p_patch, 'title') then
    if not char_length(btrim(p_patch ->> 'title')) between 4 and 120 then raise exception 'invalid_title' using errcode = '22023'; end if;
    update public.task_templates set title = btrim(p_patch ->> 'title') where id = p_template;
  end if;
  if public.json_has(p_patch, 'description') then
    if not char_length(btrim(p_patch ->> 'description')) between 10 and 600 then raise exception 'invalid_description' using errcode = '22023'; end if;
    update public.task_templates set description = btrim(p_patch ->> 'description') where id = p_template;
  end if;
  if public.json_has(p_patch, 'proof_hint') then
    update public.task_templates set proof_hint = nullif(btrim(p_patch ->> 'proof_hint'), '') where id = p_template;
  end if;
  if public.json_has(p_patch, 'base_points') then
    if p_patch ->> 'base_points' !~ '^[0-9]+$' or (p_patch ->> 'base_points')::int not between 1 and 1000 then
      raise exception 'invalid_points' using errcode = '22023';
    end if;
    update public.task_templates set base_points = (p_patch ->> 'base_points')::int where id = p_template;
  end if;
  if public.json_has(p_patch, 'co2_grams') then
    if p_patch ->> 'co2_grams' !~ '^[0-9]+$' or (p_patch ->> 'co2_grams')::int > 20000 then
      raise exception 'invalid_co2' using errcode = '22023';
    end if;
    update public.task_templates set co2_grams = (p_patch ->> 'co2_grams')::int where id = p_template;
  end if;
  if public.json_has(p_patch, 'difficulty') then
    if p_patch ->> 'difficulty' !~ '^[1-5]$' then raise exception 'invalid_difficulty' using errcode = '22023'; end if;
    update public.task_templates set difficulty = (p_patch ->> 'difficulty')::int where id = p_template;
  end if;
  if public.json_has(p_patch, 'cooldown_hours') then
    if p_patch ->> 'cooldown_hours' !~ '^[0-9]+$' or (p_patch ->> 'cooldown_hours')::int > 8760 then
      raise exception 'invalid_cooldown' using errcode = '22023';
    end if;
    update public.task_templates set cooldown_hours = (p_patch ->> 'cooldown_hours')::int where id = p_template;
  end if;
  if public.json_has(p_patch, 'status') then
    if coalesce(p_patch ->> 'status', '') not in ('active', 'draft', 'retired', 'flagged_duplicate') then
      raise exception 'invalid_status' using errcode = '22023';
    end if;
    update public.task_templates set status = p_patch ->> 'status' where id = p_template;
  end if;

  select to_jsonb(t.*) into v_after from public.task_templates t where t.id = p_template;
  perform public.admin_audit('template.update', 'task_template', p_template::text, to_jsonb(r), v_after);
  return v_after;
end;
$$;

-- ── 5. Broadcast ─────────────────────────────────────────────────────────
-- One sitewide notice, every active member, capped so a fat-fingered call
-- cannot try to write a million rows.

create or replace function public.admin_broadcast(p_title text, p_body text, p_kind text default 'system')
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(btrim(p_title)) < 3 or char_length(btrim(p_title)) > 120 then raise exception 'invalid_title' using errcode = '22023'; end if;
  if char_length(p_body) < 1 or char_length(p_body) > 600 then raise exception 'invalid_body' using errcode = '22023'; end if;
  if coalesce(p_kind, '') not in ('system', 'event', 'task', 'social', 'arena', 'reward', 'leaderboard') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  with sent as (
    insert into public.notifications (user_id, kind, title, body)
    select p.id, p_kind::text, btrim(p_title), p_body
      from public.profiles p
     where p.deleted_at is null
     limit 5000
    returning 1
  )
  select count(*) into v_n from sent;

  perform public.admin_audit('broadcast', 'site', null, null,
    jsonb_build_object('title', p_title, 'kind', p_kind, 'recipients', v_n));
  return v_n;
end;
$$;

-- ── 6. The line refills itself ───────────────────────────────────────────
-- verify_user_task now tops the day back up when a grower drains it: as long
-- as today's assigned volume is under the cap, the next slice of the shared
-- pool rolls in. The cooldown check inside assign_tasks guarantees the refill
-- continues where the line left off rather than repeating the morning.

create or replace function public.maybe_refill_today_tasks(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_today date := public.local_today(p_user);
  v_cap int := public.cfg_num('daily_task_cap', 18)::int;
  v_used int;
begin
  if exists (
    select 1 from public.user_tasks
     where user_id = p_user and assigned_on = v_today and state = 'active' and not self_assigned
  ) then
    return; -- work still waiting; nothing to refill
  end if;

  select count(*) into v_used
    from public.user_tasks
   where user_id = p_user and assigned_on = v_today and not self_assigned;
  if v_used >= v_cap then return; end if;

  perform public.assign_tasks(p_user, v_today);
end;
$$;

-- Wire the refill into the single verification path, including the human
-- review route that pays hours later. Body mirrors 20261202000400 as applied
-- on the live database, with the refill hook added at the end.
create or replace function public.verify_user_task(p_task uuid, p_verdict jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  p public.profiles;
  e public.ledger_entries;
  v_raw bigint;
  v_day date;
  v_streak integer;
  v_reward bigint;
  v_milestones jsonb := public.cfg_json('streak_milestones', '{"7":100,"30":300,"100":750,"365":2000,"1000":5000}');
begin
  select u.*, t.base_points, t.co2_grams, t.title
    into r
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.id = p_task
     for update of u;
  if not found then raise exception 'task_not_found' using errcode = 'P0002'; end if;
  if r.state not in ('active', 'submitted') then raise exception 'task_not_verifiable' using errcode = 'P0001'; end if;

  select * into p from public.profiles where id = r.user_id for update;

  v_raw := floor(r.base_points * r.multiplier
                 * (case when r.is_daily_bonus then public.cfg_num('daily_bonus_multiplier', 1.5) else 1 end)
                 * (1 + least(0.2, p.prestige * 0.02)));

  e := public.credit_user(r.user_id, v_raw, 'task_verified', 'task', r.id, 'task:' || r.id::text,
                          jsonb_build_object('template_id', r.template_id, 'co2_grams', r.co2_grams, 'daily_bonus', r.is_daily_bonus));

  update public.user_tasks
     set state = 'verified', points_awarded = e.amount, resolved_at = now(),
         ai_verdict = coalesce(ai_verdict, '{}') || coalesce(p_verdict, '{}')
   where id = r.id;
  update public.task_templates set times_completed = times_completed + 1 where id = r.template_id;

  -- Streak: the day that counts is the day the proof was submitted, so a
  -- slow human review never costs anyone their streak.
  v_day := (coalesce(r.submitted_at, now()) at time zone coalesce(p.timezone, 'UTC'))::date;
  v_streak := p.streak_current;
  if p.last_active_date is null or p.last_active_date < v_day then
    v_streak := case when p.last_active_date = v_day - 1 and p.streak_current > 0 then p.streak_current + 1 else 1 end;
    update public.profiles
       set streak_current = v_streak, streak_best = greatest(streak_best, v_streak), last_active_date = v_day
     where id = r.user_id;
    v_reward := (v_milestones ->> v_streak::text)::bigint;
    if v_reward is not null then
      perform public.credit_user(r.user_id, v_reward, 'streak_milestone', 'streak', null,
                                 format('streak:%s:%s:%s', r.user_id, v_streak, v_day - (v_streak - 1)),
                                 jsonb_build_object('days', v_streak));
      insert into public.notifications (user_id, kind, title, body, data)
      values (r.user_id, 'streak', format('%s-day streak!', v_streak), format('+%s Spark milestone bonus.', v_reward), jsonb_build_object('days', v_streak));
    end if;
  end if;

  -- The referral is paid on the referee's first verified task (§10.5).
  if not exists (select 1 from public.user_tasks where user_id = r.user_id and state = 'verified' and id <> r.id) then
    perform public.pay_pending_referral(r.user_id);
  end if;

  insert into public.notifications (user_id, kind, title, body, data)
  values (r.user_id, 'task', 'Task verified', format('+%s Spark · %s', e.amount, r.title), jsonb_build_object('task_id', r.id, 'spark', e.amount));

  -- The line refills itself: an empty plate pulls the next slice of the
  -- shared pool in. Best effort — this must never fail a payout.
  begin
    perform public.maybe_refill_today_tasks(r.user_id);
  exception when others then
    null;
  end;

  return jsonb_build_object('outcome', 'verified', 'spark', e.amount, 'raw', v_raw, 'tapered', e.amount < v_raw, 'streak', v_streak, 'balance', e.balance_after);
end;
$$;

-- ── 6b. Self-exclusion + clearer ledger attribution ─────────────────────

-- A member's Arena self-exclusion is their own protection; only they (or
-- staff, carefully) can end it early. Support-level on purpose: the arena
-- team fields these calls.
create or replace function public.admin_set_self_exclusion(p_user uuid, p_days int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz;
  v_before timestamptz;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_days < 0 or p_days > 3650 then raise exception 'invalid_duration' using errcode = '22023'; end if;

  select self_excluded_until into v_before from public.profiles where id = p_user;
  if not found then raise exception 'user_not_found' using errcode = 'P0002'; end if;

  v_until := case when p_days = 0 then null else now() + (p_days || ' days')::interval end;
  update public.profiles set self_excluded_until = v_until where id = p_user;

  perform public.admin_audit('user.self_exclusion', 'profile', p_user::text,
    jsonb_build_object('before', v_before), jsonb_build_object('until', v_until));
  return jsonb_build_object('ok', true, 'until', v_until);
end;
$$;

-- The ledger line a member reads should say who moved their Spark. The
-- adjustment RPC now stamps the acting admin's username next to their id, so
-- the wallet renders "Adjustment from EcoSpark — by ecospark_admin: <note>".
create or replace function public.admin_adjust_spark(p_user uuid, p_amount bigint, p_reason_note text, p_confirm text)
returns public.ledger_entries language plpgsql security definer set search_path = '' as $$
declare
  e public.ledger_entries;
  v_admin text;
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_reason_note is null or char_length(trim(p_reason_note)) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  if p_confirm is distinct from format('%s %s', case when p_amount > 0 then 'GRANT' else 'REVOKE' end, abs(p_amount)) then
    raise exception 'confirmation_mismatch' using errcode = '22023';
  end if;
  select coalesce(username::text, 'staff') into v_admin from public.profiles where id = auth.uid();
  e := public.credit_user(p_user, p_amount, case when p_amount > 0 then 'admin_grant' else 'admin_revoke' end::public.ledger_reason,
                          'admin', null, null,
                          jsonb_build_object('note', p_reason_note, 'admin', auth.uid(), 'admin_username', v_admin, 'by', 'Admin'));
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
  values (auth.uid(), 'spark.adjust', 'profile', p_user::text, jsonb_build_object('amount', p_amount, 'note', p_reason_note, 'entry', e.id));
  return e;
end;
$$;

-- ── 7. The verdict answers to the person, not just the queue ────────────
-- verified/review/rejected responses carry the checker's reason (and the
-- synthetic-image confidence on a rejection) back to the sheet, so the
-- decision is legible instead of a bare "not quite".

create or replace function public.submit_task_proof(p_task uuid, p_proof jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  r record;
  v_min integer;
  v_elapsed numeric;
  v_key public.task_quiz_keys;
  v_answers smallint[];
  v_score integer := 0;
  v_path text;
  v_ai jsonb;
  v_decision text;
  v_out jsonb;
  i integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  select u.*, t.proof_type, t.proof_config
    into r
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.id = p_task and u.user_id = v_uid
     for update of u;
  if not found then raise exception 'task_not_found' using errcode = 'P0002'; end if;

  if exists (select 1 from public.profiles where id = v_uid and banned_until > now()) then
    raise exception 'account_restricted' using errcode = '42501';
  end if;
  if r.expires_at <= now() and r.state = 'active' then
    update public.user_tasks set state = 'expired', resolved_at = now() where id = p_task;
    raise exception 'task_expired' using errcode = 'P0001';
  end if;
  -- One free resubmission after a rejection (§11.4).
  if not (r.state = 'active' or (r.state = 'rejected' and r.attempts < 2)) then
    raise exception 'task_not_active' using errcode = 'P0001';
  end if;

  update public.user_tasks set attempts = attempts + 1, state = 'active' where id = p_task;

  case r.proof_type
    when 'none', 'checkbox' then
      return public.verify_user_task(p_task, jsonb_build_object('method', 'self_declared'));

    when 'timer' then
      v_min := coalesce((r.proof_config ->> 'min_seconds')::integer, 1200);
      if r.timer_started_at is null then raise exception 'timer_not_started' using errcode = 'P0001'; end if;
      v_elapsed := extract(epoch from now() - r.timer_started_at);
      if v_elapsed < v_min then
        return jsonb_build_object('outcome', 'rejected', 'resubmit', true,
          'reason', format('The server counted %s of %s minutes.', floor(v_elapsed / 60), v_min / 60));
      end if;
      return public.verify_user_task(p_task, jsonb_build_object('method', 'timer', 'elapsed_seconds', floor(v_elapsed)));

    when 'quiz' then
      select * into v_key from public.task_quiz_keys where template_id = r.template_id;
      if not found then raise exception 'quiz_not_configured' using errcode = 'P0002'; end if;
      select coalesce(array_agg(x::smallint), '{}') into v_answers from jsonb_array_elements_text(coalesce(p_proof -> 'answers', '[]')) x;
      for i in 1 .. coalesce(array_length(v_key.answers, 1), 0) loop
        if i <= coalesce(array_length(v_answers, 1), 0) and v_answers[i] = v_key.answers[i] then v_score := v_score + 1; end if;
      end loop;
      if v_score >= v_key.pass_count then
        return public.verify_user_task(p_task, jsonb_build_object('method', 'quiz', 'score', v_score));
      end if;
      if r.attempts + 1 >= 3 then
        update public.user_tasks set state = 'rejected', resolved_at = now(), review_note = 'Quiz attempts exhausted' where id = p_task;
      end if;
      return jsonb_build_object('outcome', 'rejected', 'resubmit', r.attempts + 1 < 3,
        'reason', format('You scored %s of %s — you need %s to pass.', v_score, array_length(v_key.answers, 1), v_key.pass_count));

    when 'photo', 'receipt' then
      v_path := p_proof ->> 'proof_url';
      -- Must point into the caller's own folder of the private proofs bucket.
      if v_path is null or split_part(v_path, '/', 1) <> v_uid::text then
        raise exception 'invalid_proof_path' using errcode = '22023';
      end if;

      v_ai := case when jsonb_typeof(p_proof -> 'ai_verdict') = 'object' then p_proof -> 'ai_verdict' end;
      v_decision := v_ai ->> 'decision';

      if v_decision = 'verified' then
        update public.user_tasks
           set proof_url = v_path, proof_data = p_proof - 'proof_url' - 'ai_verdict',
               ai_verdict = v_ai - 'decision', submitted_at = now()
         where id = p_task;
        v_out := public.verify_user_task(p_task, v_ai - 'decision');
        return v_out || jsonb_build_object('ai_reason', v_ai ->> 'reason');
      end if;

      if v_decision = 'rejected' then
        update public.user_tasks
           set state = 'rejected', proof_url = v_path,
               proof_data = p_proof - 'proof_url' - 'ai_verdict',
               ai_verdict = v_ai - 'decision',
               review_note = left(coalesce(v_ai ->> 'reason', 'The photo did not show the task'), 280),
               resolved_at = now()
         where id = p_task;
        return jsonb_build_object('outcome', 'rejected', 'resubmit', r.attempts + 1 < 2,
          'reason', coalesce(v_ai ->> 'reason', 'That photo did not show this task being done.'),
          'ai_generated', coalesce((v_ai ->> 'ai_generated')::boolean, false),
          'ai_confidence', v_ai -> 'ai_confidence');
      end if;

      update public.user_tasks
         set state = 'submitted', proof_url = v_path,
             proof_data = p_proof - 'proof_url' - 'ai_verdict',
             ai_verdict = v_ai, submitted_at = now()
       where id = p_task;
      return jsonb_build_object('outcome', 'review', 'ai_reason', v_ai ->> 'reason');

    else
      raise exception 'proof_type_not_supported' using errcode = '0A000';
  end case;
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────
revoke all on function public.json_has(jsonb, text) from public;
revoke all on function public.admin_audit(text, text, text, jsonb, jsonb) from public;
revoke all on function public.admin_list_users(text, text, int, int) from public;
revoke all on function public.admin_user_overview(uuid) from public;
revoke all on function public.admin_force_assign_task(uuid, uuid) from public;
revoke all on function public.admin_clear_today_tasks(uuid) from public;
revoke all on function public.admin_set_streak(uuid, int) from public;
revoke all on function public.admin_update_reward_item(uuid, jsonb) from public;
revoke all on function public.admin_update_loot_table(uuid, jsonb) from public;
revoke all on function public.admin_grant_item(uuid, uuid, int) from public;
revoke all on function public.admin_update_template(uuid, jsonb) from public;
revoke all on function public.admin_broadcast(text, text, text) from public;
revoke all on function public.maybe_refill_today_tasks(uuid) from public;
revoke all on function public.admin_set_self_exclusion(uuid, int) from public;
revoke all on function public.admin_adjust_spark(uuid, bigint, text, text) from public;
revoke all on function public.submit_task_proof(uuid, jsonb) from public;

grant execute on function public.admin_audit(text, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.admin_list_users(text, text, int, int) to authenticated;
grant execute on function public.admin_user_overview(uuid) to authenticated;
grant execute on function public.admin_force_assign_task(uuid, uuid) to authenticated;
grant execute on function public.admin_clear_today_tasks(uuid) to authenticated;
grant execute on function public.admin_set_streak(uuid, int) to authenticated;
grant execute on function public.admin_update_reward_item(uuid, jsonb) to authenticated;
grant execute on function public.admin_update_loot_table(uuid, jsonb) to authenticated;
grant execute on function public.admin_grant_item(uuid, uuid, int) to authenticated;
grant execute on function public.admin_update_template(uuid, jsonb) to authenticated;
grant execute on function public.admin_broadcast(text, text, text) to authenticated;
grant execute on function public.maybe_refill_today_tasks(uuid) to service_role;
grant execute on function public.admin_set_self_exclusion(uuid, int) to authenticated;
grant execute on function public.admin_adjust_spark(uuid, bigint, text, text) to authenticated;
grant execute on function public.submit_task_proof(uuid, jsonb) to authenticated;
