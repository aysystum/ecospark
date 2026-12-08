-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1400 · progression: shop, cases, achievements, boards and
-- the weekly close. Spec §13, §14, §15, §23.4, §23.6.
--
--   purchase_reward(item, key)          the shop (§14.1): tier, supply,
--                                       window and price checked here
--   open_loot_box(box, client, key)     cases (§14.2), provably fair and
--                                       with pity timers
--   sync_my_achievements()              progress, unlocks and payouts (§23.6)
--   get_board(board, scope, lim, off)   weekly / streak / all-time (§13)
--   job_weekly_close()                  the Sunday close (§13.1)
--
-- Cases use the casino's commit–reveal system (§20.1), computed here with
-- pgcrypto so the server seed never leaves the database:
--
--   pair      the user's active fairness_seeds row (shared with the casino,
--             so the nonce is unique across every bet and opening)
--   bytes     HMAC_SHA256(key = server_seed, msg = "<client_seed>:<nonce>:0")
--   u32       bytes 0..3 big-endian, i.e. the first fair float f = u32 / 2³²
--   eligible  every drop-table entry, or only those at or above the pity
--             floor when a pity timer has run out
--   t         ⌊f · W⌋ = (u32 · W) >> 32, W = total eligible weight
--   result    walking eligible entries in table order, the first whose
--             running weight exceeds t
--
-- lib/progression/cases.ts mirrors this exactly (integer maths, no floating
-- point at the boundary) and the Cases tab replays every opening in-browser
-- once the pair is rotated and its server seed revealed.
--
-- Pity (§14.2): an epic or better within 20 cases and a legendary or better
-- within 60, per user and per case, and only for cases that can drop that
-- rarity. The floor applied is recorded on the opening so a replay needs
-- nothing hidden.
--
-- Idempotency keys are namespaced per user and action inside each function,
-- so one user's key can never collide with, or reveal, another user's entry.
-- ════════════════════════════════════════════════════════════════════════

-- Openings record what a replay needs beyond the seeds: the weighted index
-- the float selected, the pity floor in force, and the price paid.
alter table public.loot_box_openings
  add column if not exists roll_index bigint,
  add column if not exists pity_floor public.rarity,
  add column if not exists price      bigint;

-- ── Fairness primitives ─────────────────────────────────────────────────

-- First four HMAC bytes for (seed pair, nonce, cursor) as an unsigned int.
create or replace function public.fair_u32(p_server_seed text, p_client_seed text, p_nonce bigint, p_cursor integer default 0, p_offset integer default 0)
returns bigint language sql stable strict set search_path = '' as $$
  with h as (
    select extensions.hmac(convert_to(p_client_seed || ':' || p_nonce::text || ':' || p_cursor::text, 'UTF8'),
                           convert_to(p_server_seed, 'UTF8'), 'sha256') as b
  )
  select (get_byte(h.b, p_offset)::bigint << 24) + (get_byte(h.b, p_offset + 1)::bigint << 16)
       + (get_byte(h.b, p_offset + 2)::bigint << 8) + get_byte(h.b, p_offset + 3)::bigint
    from h;
$$;

-- Weighted pick from a drop table. Mirrors pickCaseEntry() in
-- lib/progression/cases.ts. A floor no entry can meet is ignored.
create or replace function public.loot_pick(p_entries jsonb, p_u32 bigint, p_floor public.rarity)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_floor public.rarity := p_floor;
  v_total bigint := 0;
  v_acc bigint := 0;
  v_t bigint;
  x record;
begin
  if p_u32 is null or p_u32 < 0 or p_u32 >= 4294967296 then
    raise exception 'invalid_roll' using errcode = '22023';
  end if;
  if v_floor is not null and not exists (
    select 1 from jsonb_array_elements(p_entries) e where (e ->> 'rarity')::public.rarity >= v_floor
  ) then
    v_floor := null;
  end if;
  for x in select e.value as entry from jsonb_array_elements(p_entries) with ordinality as e(value, idx) order by e.idx loop
    if v_floor is null or (x.entry ->> 'rarity')::public.rarity >= v_floor then
      v_total := v_total + (x.entry ->> 'weight')::bigint;
    end if;
  end loop;
  if v_total <= 0 then raise exception 'empty_drop_table' using errcode = 'P0001'; end if;

  v_t := (p_u32 * v_total) >> 32;
  for x in select e.value as entry from jsonb_array_elements(p_entries) with ordinality as e(value, idx) order by e.idx loop
    if v_floor is null or (x.entry ->> 'rarity')::public.rarity >= v_floor then
      v_acc := v_acc + (x.entry ->> 'weight')::bigint;
      if v_t < v_acc then
        return x.entry || jsonb_build_object('roll_index', v_t, 'total_weight', v_total, 'floor', v_floor);
      end if;
    end if;
  end loop;
  raise exception 'empty_drop_table' using errcode = 'P0001';
end;
$$;

-- The caller's active seed pair, locked for the opening; created on demand
-- exactly as signup creates it (20261202000900_auth.sql).
create or replace function public.active_seed_pair(p_user uuid)
returns public.fairness_seeds language plpgsql security definer set search_path = '' as $$
declare
  s public.fairness_seeds;
  v_seed text;
begin
  select * into s from public.fairness_seeds where user_id = p_user and active for update;
  if found then return s; end if;
  v_seed := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.fairness_seeds (user_id, server_seed_hash, client_seed)
  values (p_user, encode(extensions.digest(v_seed, 'sha256'), 'hex'), encode(extensions.gen_random_bytes(8), 'hex'))
  returning * into s;
  insert into public.fairness_seed_secrets (seed_id, server_seed) values (s.id, v_seed);
  return s;
end;
$$;

-- ── Inventory ───────────────────────────────────────────────────────────

-- Adds an item to a user's collection. A copy they already hold becomes one
-- shard of its rarity instead (§14.2, §23.4), so a duplicate is never dead.
create or replace function public.grant_item(p_user uuid, p_item uuid, p_via text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.reward_items;
  v_shards integer;
begin
  select * into r from public.reward_items where id = p_item;
  if not found then raise exception 'item_not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.user_inventory where user_id = p_user and item_id = p_item and quantity > 0) then
    insert into public.user_shards (user_id, rarity, quantity) values (p_user, r.rarity, 1)
    on conflict (user_id, rarity) do update set quantity = public.user_shards.quantity + 1
    returning quantity into v_shards;
    return jsonb_build_object('duplicate', true, 'shards', jsonb_build_object('rarity', r.rarity, 'quantity', v_shards));
  end if;
  insert into public.user_inventory (user_id, item_id, acquired_via, quantity, acquired_at)
  values (p_user, p_item, p_via, 1, now())
  on conflict (user_id, item_id) do update
     set quantity = 1, acquired_via = excluded.acquired_via, acquired_at = excluded.acquired_at;
  return jsonb_build_object('duplicate', false, 'shards', null);
end;
$$;

-- ── The shop (§14.1) ────────────────────────────────────────────────────

create or replace function public.purchase_reward(p_item uuid, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  p public.profiles;
  r public.reward_items;
  e public.ledger_entries;
  w public.wallets;
  v_qty integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'invalid_idempotency_key' using errcode = '22023';
  end if;
  v_key := 'shop:' || v_uid::text || ':' || p_idempotency_key;
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));

  -- A retried request returns the original purchase instead of charging twice.
  select * into e from public.ledger_entries where idempotency_key = v_key;
  if found then
    select quantity into v_qty from public.user_inventory where user_id = v_uid and item_id = e.ref_id;
    select * into w from public.wallets where user_id = v_uid;
    return jsonb_build_object('item_id', e.ref_id, 'quantity', coalesce(v_qty, 0), 'price', -e.amount,
                              'balance', w.balance, 'locked', w.locked, 'entry_id', e.id, 'replayed', true);
  end if;

  select * into p from public.profiles where id = v_uid;
  if p.banned_until > now() then raise exception 'account_restricted' using errcode = '42501'; end if;

  -- Row lock: supply and the sold counter move together.
  select * into r from public.reward_items where id = p_item for update;
  if not found then raise exception 'item_not_found' using errcode = 'P0002'; end if;
  if r.type = 'loot_box' then raise exception 'open_cases_instead' using errcode = '22023'; end if;
  if not r.purchasable or r.price is null then raise exception 'not_for_sale' using errcode = 'P0001'; end if;
  if r.available_from is not null and r.available_from > now() then raise exception 'not_yet_available' using errcode = 'P0001'; end if;
  if r.available_until is not null and r.available_until <= now() then raise exception 'no_longer_available' using errcode = 'P0001'; end if;
  if p.tier < r.requires_tier then
    raise exception 'tier_too_low' using errcode = 'P0001', detail = format('requires tier %s', r.requires_tier);
  end if;
  if r.requires_achievement is not null and not exists (
    select 1 from public.user_achievements
     where user_id = v_uid and achievement_id = r.requires_achievement and unlocked_at is not null
  ) then
    raise exception 'achievement_required' using errcode = 'P0001';
  end if;
  if r.supply is not null and r.sold >= r.supply then raise exception 'sold_out' using errcode = 'P0001'; end if;

  e := public.post_ledger(v_uid, -r.price::bigint, 0, 'reward_purchase', 'reward', r.id, v_key,
                          jsonb_build_object('item', r.slug, 'name', r.name, 'type', r.type, 'rarity', r.rarity));

  update public.reward_items set sold = sold + 1 where id = r.id;
  insert into public.user_inventory (user_id, item_id, acquired_via, quantity)
  values (v_uid, r.id, 'purchase', 1)
  on conflict (user_id, item_id) do update set quantity = public.user_inventory.quantity + 1
  returning quantity into v_qty;

  return jsonb_build_object('item_id', r.id, 'slug', r.slug, 'quantity', v_qty, 'price', r.price,
                            'balance', e.balance_after, 'locked', e.locked_after, 'entry_id', e.id, 'replayed', false);
end;
$$;

-- ── Cases (§14.2) ───────────────────────────────────────────────────────

-- The client-facing record of one opening (also what a retry returns).
create or replace function public.loot_opening_json(p_opening uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'opening_id', o.id,
           'box_id', o.box_item_id,
           'item', jsonb_build_object('id', r.id, 'slug', r.slug, 'name', r.name, 'type', r.type, 'rarity', r.rarity, 'data', r.data),
           'duplicate', o.duplicate,
           'price', o.price,
           'opened_at', o.opened_at,
           'fair', jsonb_build_object('seed_id', o.seed_id, 'server_seed_hash', o.server_seed_hash, 'client_seed', o.client_seed,
                                      'nonce', o.nonce, 'roll_index', o.roll_index, 'pity_floor', o.pity_floor))
    from public.loot_box_openings o
    join public.reward_items r on r.id = o.result_item_id
   where o.id = p_opening;
$$;

create or replace function public.open_loot_box(p_box uuid, p_client_seed text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  p public.profiles;
  b public.reward_items;
  t public.loot_box_tables;
  pt public.user_pity;
  s public.fairness_seeds;
  item public.reward_items;
  e public.ledger_entries;
  w public.wallets;
  v_cfg jsonb := public.cfg_json('case_pity', '{"epic":20,"legendary":60}');
  v_epic_n integer;
  v_legendary_n integer;
  v_secret text;
  v_client text;
  v_nonce bigint;
  v_has_epic boolean;
  v_has_legendary boolean;
  v_floor public.rarity;
  v_pick jsonb;
  v_rarity public.rarity;
  v_dup boolean;
  v_grant jsonb;
  v_opening uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'invalid_idempotency_key' using errcode = '22023';
  end if;
  v_key := 'case:' || v_uid::text || ':' || p_idempotency_key;
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));

  select * into e from public.ledger_entries where idempotency_key = v_key;
  if found then
    select * into w from public.wallets where user_id = v_uid;
    select * into pt from public.user_pity where user_id = v_uid and box_item_id = p_box;
    return public.loot_opening_json(e.ref_id) || jsonb_build_object(
      'pity', jsonb_build_object('since_epic', coalesce(pt.since_epic, 0), 'since_legendary', coalesce(pt.since_legendary, 0)),
      'balance', w.balance, 'locked', w.locked, 'replayed', true);
  end if;

  select * into p from public.profiles where id = v_uid;
  if p.banned_until > now() then raise exception 'account_restricted' using errcode = '42501'; end if;
  -- A case is a gamble (§14.2): an Arena break pauses cases too.
  if p.self_excluded_until > now() then raise exception 'self_excluded' using errcode = 'P0001'; end if;

  select * into b from public.reward_items where id = p_box;
  if not found or b.type <> 'loot_box' then raise exception 'case_not_found' using errcode = 'P0002'; end if;
  if not b.purchasable or b.price is null then raise exception 'not_for_sale' using errcode = 'P0001'; end if;
  if b.available_from is not null and b.available_from > now() then raise exception 'not_yet_available' using errcode = 'P0001'; end if;
  if b.available_until is not null and b.available_until <= now() then raise exception 'no_longer_available' using errcode = 'P0001'; end if;
  if p.tier < b.requires_tier then
    raise exception 'tier_too_low' using errcode = 'P0001', detail = format('requires tier %s', b.requires_tier);
  end if;

  select * into t from public.loot_box_tables where box_item_id = p_box;
  if not found or jsonb_typeof(t.entries) <> 'array' or jsonb_array_length(t.entries) = 0 then
    raise exception 'empty_drop_table' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_array_elements(t.entries) x
     where jsonb_typeof(x -> 'weight') <> 'number' or (x ->> 'weight')::numeric <= 0
        or (x ->> 'weight')::numeric <> floor((x ->> 'weight')::numeric)
        or not exists (select 1 from public.reward_items ri where ri.id::text = x ->> 'item_id')
  ) then
    raise exception 'drop_table_invalid' using errcode = 'P0001';
  end if;

  v_epic_n := greatest(1, coalesce((v_cfg ->> 'epic')::integer, 20));
  v_legendary_n := greatest(1, coalesce((v_cfg ->> 'legendary')::integer, 60));
  select exists (select 1 from jsonb_array_elements(t.entries) x where (x ->> 'rarity')::public.rarity >= 'epic'),
         exists (select 1 from jsonb_array_elements(t.entries) x where (x ->> 'rarity')::public.rarity >= 'legendary')
    into v_has_epic, v_has_legendary;

  insert into public.user_pity (user_id, box_item_id) values (v_uid, p_box) on conflict do nothing;
  select * into pt from public.user_pity where user_id = v_uid and box_item_id = p_box for update;
  v_floor := case
    when v_has_legendary and pt.since_legendary >= v_legendary_n - 1 then 'legendary'::public.rarity
    when v_has_epic and pt.since_epic >= v_epic_n - 1 then 'epic'::public.rarity
  end;

  -- Commit–reveal: the pair was committed before this call; the nonce only rises.
  s := public.active_seed_pair(v_uid);
  select server_seed into v_secret from public.fairness_seed_secrets where seed_id = s.id;
  if v_secret is null then raise exception 'seed_unavailable' using errcode = 'P0001'; end if;
  v_client := coalesce(nullif(btrim(p_client_seed), ''), s.client_seed);
  if v_client !~ '^[!-~]{1,64}$' then raise exception 'invalid_client_seed' using errcode = '22023'; end if;
  v_nonce := s.nonce;
  update public.fairness_seeds set nonce = nonce + 1 where id = s.id;

  v_pick := public.loot_pick(t.entries, public.fair_u32(v_secret, v_client, v_nonce, 0, 0), v_floor);
  select * into item from public.reward_items where id = (v_pick ->> 'item_id')::uuid;
  v_rarity := (v_pick ->> 'rarity')::public.rarity;
  v_floor := (v_pick ->> 'floor')::public.rarity;
  v_dup := exists (select 1 from public.user_inventory where user_id = v_uid and item_id = item.id and quantity > 0);

  e := public.post_ledger(v_uid, -b.price::bigint, 0, 'case_purchase', 'loot_box', v_opening, v_key,
                          jsonb_build_object('box', b.slug, 'box_name', b.name, 'result', item.slug, 'result_name', item.name,
                                             'rarity', v_rarity, 'duplicate', v_dup, 'nonce', v_nonce,
                                             'server_seed_hash', s.server_seed_hash, 'client_seed', v_client, 'pity_floor', v_floor));
  v_grant := public.grant_item(v_uid, item.id, 'loot_box');

  insert into public.loot_box_openings (id, user_id, box_item_id, seed_id, server_seed_hash, client_seed, nonce,
                                        result_item_id, duplicate, roll_index, pity_floor, price)
  values (v_opening, v_uid, p_box, s.id, s.server_seed_hash, v_client, v_nonce,
          item.id, (v_grant ->> 'duplicate')::boolean, (v_pick ->> 'roll_index')::bigint, v_floor, b.price);

  update public.user_pity
     set since_epic = case when not v_has_epic or v_rarity >= 'epic' then 0 else since_epic + 1 end,
         since_legendary = case when not v_has_legendary or v_rarity >= 'legendary' then 0 else since_legendary + 1 end
   where user_id = v_uid and box_item_id = p_box
   returning * into pt;

  return public.loot_opening_json(v_opening) || jsonb_build_object(
    'shards', v_grant -> 'shards',
    'pity', jsonb_build_object('since_epic', pt.since_epic, 'since_legendary', pt.since_legendary),
    'balance', e.balance_after, 'locked', e.locked_after, 'replayed', false);
end;
$$;

-- ── Achievements (§23.6) ────────────────────────────────────────────────
-- Progress is computed from the user's own record, never reported by the
-- client. Newly met criteria unlock once and pay points_reward through
-- credit_user with a per-achievement idempotency key. Hidden achievements
-- come back masked until unlocked.

create or replace function public.sync_my_achievements()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  p public.profiles;
  a public.achievements;
  ua public.user_achievements;
  v_stats jsonb;
  v_key text;
  v_target bigint;
  v_progress bigint;
  v_lo integer;
  v_hi integer;
  v_unlock boolean;
  v_out jsonb := '[]'::jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select * into p from public.profiles where id = v_uid;
  if not found then raise exception 'profile_not_found' using errcode = 'P0002'; end if;

  v_stats := jsonb_build_object(
    'tasks_verified', (select count(*) from public.user_tasks u where u.user_id = v_uid and u.state = 'verified'),
    'streak', greatest(p.streak_current, p.streak_best),
    'courses', (select count(distinct c.course_id) from public.user_course_progress c
                 where c.user_id = v_uid and c.lesson_id is null and c.state = 'completed'),
    'paths', (select count(*) from (
                select c.path from public.courses c where c.status = 'published' group by c.path
                having bool_and(exists (select 1 from public.user_course_progress u
                                         where u.user_id = v_uid and u.course_id = c.id and u.lesson_id is null and u.state = 'completed'))) x),
    'following', (select count(*) from public.follows f where f.follower_id = v_uid),
    'guild_founded', (select count(*) from public.guilds g where g.owner_id = v_uid),
    'bets', (select count(*) from public.casino_bets cb where cb.user_id = v_uid)
            + (select count(*) from public.prediction_stakes ps where ps.user_id = v_uid),
    'items', (select count(*) from public.user_inventory i join public.reward_items r on r.id = i.item_id
               where i.user_id = v_uid and i.quantity > 0 and r.type <> 'loot_box'),
    'co2_grams', (select coalesce(sum(t.co2_grams), 0) from public.user_tasks u
                    join public.task_templates t on t.id = u.template_id
                   where u.user_id = v_uid and u.state = 'verified')
  );

  for a in select * from public.achievements order by tier, name loop
    select k into v_key from jsonb_object_keys(a.criteria) k limit 1;
    if v_key = 'verified_hour_between' then
      v_lo := coalesce((a.criteria -> v_key ->> 0)::integer, 0);
      v_hi := coalesce((a.criteria -> v_key ->> 1)::integer, 24);
      v_target := 1;
      v_progress := least(1, (select count(*) from public.user_tasks u
                               where u.user_id = v_uid and u.state = 'verified' and u.resolved_at is not null
                                 and extract(hour from u.resolved_at at time zone coalesce(p.timezone, 'UTC')) >= v_lo
                                 and extract(hour from u.resolved_at at time zone coalesce(p.timezone, 'UTC')) < v_hi));
    else
      v_target := greatest(1, coalesce((a.criteria ->> v_key)::numeric, 1))::bigint;
      v_progress := least(v_target, coalesce((v_stats ->> v_key)::bigint, 0));
    end if;

    select * into ua from public.user_achievements where user_id = v_uid and achievement_id = a.id for update;
    v_unlock := ua.unlocked_at is null and v_progress >= v_target;
    insert into public.user_achievements (user_id, achievement_id, progress, unlocked_at)
    values (v_uid, a.id, v_progress, case when v_unlock then now() end)
    on conflict (user_id, achievement_id) do update
       set progress = greatest(public.user_achievements.progress, excluded.progress),
           unlocked_at = coalesce(public.user_achievements.unlocked_at, excluded.unlocked_at)
    returning * into ua;

    if v_unlock then
      if a.points_reward > 0 then
        perform public.credit_user(v_uid, a.points_reward, 'achievement', 'achievement', a.id,
                                   'achievement:' || a.id::text || ':' || v_uid::text, jsonb_build_object('slug', a.slug, 'name', a.name));
      end if;
      insert into public.notifications (user_id, kind, title, body, data)
      values (v_uid, 'reward', 'Achievement unlocked: ' || a.name,
              case when a.points_reward > 0 then format('+%s Spark. %s', a.points_reward, a.description) else a.description end,
              jsonb_build_object('href', '/rewards?tab=achievements', 'slug', a.slug));
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'slug', case when a.hidden and ua.unlocked_at is null then null else a.slug end,
      'name', case when a.hidden and ua.unlocked_at is null then null else a.name end,
      'description', case when a.hidden and ua.unlocked_at is null then null else a.description end,
      'icon', case when a.hidden and ua.unlocked_at is null then null else a.icon end,
      'category', a.category,
      'tier', a.tier,
      'points', a.points_reward,
      'hidden', a.hidden,
      'criterion', case when a.hidden and ua.unlocked_at is null then null else v_key end,
      'progress', case when a.hidden and ua.unlocked_at is null then null else ua.progress end,
      'target', case when a.hidden and ua.unlocked_at is null then null else v_target end,
      'unlocked_at', ua.unlocked_at,
      'just_unlocked', v_unlock));
  end loop;
  return v_out;
end;
$$;

-- ── Boards (§13) ────────────────────────────────────────────────────────
-- Public boards exclude shadow-banned accounts and anyone who turned off
-- "Show me on leaderboards" (settings.privacy.leaderboard), except to
-- themselves: they still see where they would rank (§13.4). Country boards
-- only list people who share their location, so a board never reveals it.

create or replace function public.get_board(p_board text, p_scope text default 'everyone', p_limit integer default 50, p_offset integer default 0)
returns table (rank bigint, username text, display_name text, avatar_url text, tier smallint, score bigint, secondary bigint,
               companion text, frame jsonb, title text, is_viewer boolean, total bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_country text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if p_board not in ('weekly', 'streak', 'streak_best', 'alltime') then raise exception 'invalid_board' using errcode = '22023'; end if;
  if p_scope not in ('everyone', 'following', 'country') then raise exception 'invalid_scope' using errcode = '22023'; end if;
  if p_scope <> 'everyone' and v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_scope = 'country' then select pr.country into v_country from public.profiles pr where pr.id = v_uid; end if;

  return query
  with base as (
    select pr.id, pr.username::text as uname,
           coalesce(nullif(btrim(pr.display_name), ''), pr.username::text) as dname,
           pr.avatar_url as avatar, pr.tier as ptier, pr.equipped,
           case p_board when 'weekly' then ws.score
                        when 'streak' then pr.streak_current::bigint
                        when 'streak_best' then pr.streak_best::bigint
                        else pr.lifetime_points end as s,
           case p_board when 'streak' then pr.streak_best::bigint
                        when 'streak_best' then pr.streak_current::bigint end as s2,
           case when p_board = 'weekly' then ws.reached_at end as reached
      from public.profiles pr
      left join public.weekly_scores ws on ws.user_id = pr.id
     where pr.deleted_at is null
       and (pr.id = v_uid or (not pr.shadow_banned and coalesce(pr.settings #>> '{privacy,leaderboard}', 'true') <> 'false'))
       and (p_board <> 'weekly' or ws.user_id is not null)
       and (p_scope = 'everyone' or pr.id = v_uid
            or (p_scope = 'following' and exists (select 1 from public.follows f where f.follower_id = v_uid and f.following_id = pr.id))
            or (p_scope = 'country' and v_country is not null and pr.country = v_country
                and pr.settings #> '{privacy,locationLight}' = 'true'::jsonb))
  ), ranked as (
    select b.*,
           rank() over (order by b.s desc, b.s2 desc nulls last, b.reached asc nulls last) as rnk,
           count(*) over () as cnt
      from base b
     where b.s > 0 or b.id = v_uid
  )
  select r.rnk, r.uname, r.dname, r.avatar, r.ptier, r.s, r.s2,
         r.equipped ->> 'companion',
         (select jsonb_build_object('rarity', fi.rarity, 'data', fi.data) from public.reward_items fi
           where fi.type = 'frame' and fi.id::text = r.equipped ->> 'frame'),
         (select ti.data ->> 'text' from public.reward_items ti
           where ti.type = 'title' and ti.id::text = r.equipped ->> 'title'),
         coalesce(r.id = v_uid, false), r.cnt
    from ranked r
   where (r.rnk > v_offset and r.rnk <= v_offset + v_limit) or r.id = v_uid
   order by r.rnk, r.uname;
end;
$$;

-- The weekly readers from 0800 now honour the same privacy choice.
create or replace function public.get_weekly_leaderboard(p_limit integer default 50, p_offset integer default 0)
returns table (rank bigint, user_id uuid, username text, display_name text, avatar_url text, tier smallint, score bigint, is_viewer boolean)
language sql stable security definer set search_path = '' as $$
  with ranked as (
    select s.user_id, p.username::text as username, p.display_name, p.avatar_url, p.tier, s.score,
           rank() over (order by s.score desc, s.reached_at asc) as rank
      from public.weekly_scores s
      join public.profiles p on p.id = s.user_id
     where p.deleted_at is null
       and (p.id = auth.uid() or (not p.shadow_banned and coalesce(p.settings #>> '{privacy,leaderboard}', 'true') <> 'false'))
  )
  select r.rank, r.user_id, r.username, r.display_name, r.avatar_url, r.tier, r.score, r.user_id = auth.uid()
    from ranked r
   order by r.rank
   limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0);
$$;

create or replace function public.get_my_weekly_window()
returns table (rank bigint, username text, display_name text, score bigint, is_viewer boolean)
language sql stable security definer set search_path = '' as $$
  with ranked as (
    select s.user_id, p.username::text as username, coalesce(p.display_name, p.username::text) as display_name, s.score,
           rank() over (order by s.score desc, s.reached_at asc) as rank
      from public.weekly_scores s
      join public.profiles p on p.id = s.user_id
     where p.deleted_at is null
       and (p.id = auth.uid() or (not p.shadow_banned and coalesce(p.settings #>> '{privacy,leaderboard}', 'true') <> 'false'))
  ), me as (select rank from ranked where user_id = auth.uid())
  select r.rank, r.username, r.display_name, r.score, r.user_id = auth.uid()
    from ranked r, me
   where r.rank between me.rank - 2 and me.rank + 1
   order by r.rank;
$$;

-- ── The weekly close (§13.1) ────────────────────────────────────────────

-- Prize bands [last rank, prize]. Mirrors leaderboardPrize() in
-- lib/economy/constants.ts; overridable live through app_config.
create or replace function public.leaderboard_prize_table()
returns jsonb language sql stable set search_path = '' as $$
  select public.cfg_json('leaderboard_prizes', '[[1,5000],[2,3000],[3,2000],[4,1000],[5,500],[10,300],[25,150],[50,75],[100,40]]'::jsonb);
$$;

create or replace function public.leaderboard_prize(p_rank integer)
returns bigint language sql stable set search_path = '' as $$
  select coalesce((
    select (b ->> 1)::bigint
      from jsonb_array_elements(public.leaderboard_prize_table()) with ordinality as x(b, i)
     where p_rank >= 1 and p_rank <= (b ->> 0)::integer
     order by i
     limit 1), 0);
$$;

create or replace function public.ordinal(p_n bigint)
returns text language sql immutable set search_path = '' as $$
  select p_n::text || case when p_n % 100 in (11, 12, 13) then 'th'
                           when p_n % 10 = 1 then 'st' when p_n % 10 = 2 then 'nd' when p_n % 10 = 3 then 'rd'
                           else 'th' end;
$$;

-- Closes one weekly season in a single transaction: final ranks from the
-- ledger for the exact window (equal score → earlier time of reaching it),
-- prizes through credit_user with per-user idempotency keys, the Laurel
-- frame for the top ten and the Weekly Champion title for first, and a
-- notice to everyone ranked. Safe to re-run: a closed season is a no-op.
create or replace function public.close_weekly_season(p_season uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s public.leaderboard_seasons;
  r record;
  v_n integer := 0;
  v_total bigint;
  v_laurel uuid := (select id from public.reward_items where slug = 'frame-laurel');
  v_champion uuid := (select id from public.reward_items where slug = 'title-weekly-champion');
begin
  select * into s from public.leaderboard_seasons where id = p_season for update;
  if not found or s.kind <> 'weekly' then raise exception 'season_not_found' using errcode = 'P0002'; end if;
  if s.state = 'closed' then return 0; end if;
  update public.leaderboard_seasons set state = 'closing' where id = p_season;

  insert into public.leaderboard_entries (season_id, user_id, score, rank, prize_awarded)
  select p_season, x.user_id, x.score, x.rnk, public.leaderboard_prize(x.rnk::integer)
    from (
      select l.user_id, sum(l.amount)::bigint as score,
             row_number() over (order by sum(l.amount) desc, max(l.created_at) asc, l.user_id) as rnk
        from public.ledger_entries l
        join public.profiles pr on pr.id = l.user_id
       where l.amount > 0
         and l.reason in ('task_verified', 'task_bonus', 'streak_milestone', 'learn_completed', 'quiz_perfect', 'event_reward')
         and l.created_at >= s.starts_at and l.created_at < s.ends_at + interval '1 second'
         and pr.deleted_at is null and not pr.shadow_banned
         and coalesce(pr.settings #>> '{privacy,leaderboard}', 'true') <> 'false'
       group by l.user_id
    ) x
  on conflict (season_id, user_id) do nothing;

  select count(*) into v_total from public.leaderboard_entries where season_id = p_season;

  for r in
    select le.user_id, le.rank, le.score, le.prize_awarded, pr.settings
      from public.leaderboard_entries le join public.profiles pr on pr.id = le.user_id
     where le.season_id = p_season
     order by le.rank
  loop
    if r.prize_awarded > 0 then
      perform public.credit_user(r.user_id, r.prize_awarded, 'leaderboard_prize', 'leaderboard', p_season,
                                 'lb:' || p_season::text || ':' || r.user_id::text,
                                 jsonb_build_object('rank', r.rank, 'score', r.score, 'week_start', s.starts_at));
    end if;
    if r.rank <= 10 and v_laurel is not null then perform public.grant_item(r.user_id, v_laurel, 'leaderboard'); end if;
    if r.rank = 1 and v_champion is not null then perform public.grant_item(r.user_id, v_champion, 'leaderboard'); end if;
    if coalesce(r.settings #>> '{notifications,leaderboard,inApp}', 'true') <> 'false' then
      insert into public.notifications (user_id, kind, title, body, data)
      values (r.user_id, 'leaderboard',
              case when r.prize_awarded > 0 then format('You finished %s this week', public.ordinal(r.rank)) else 'The weekly board closed' end,
              case when r.prize_awarded > 0 then format('Your %s Spark prize is in your wallet. A new week has started.', r.prize_awarded)
                   else format('You finished %s of %s. A new week has started.', public.ordinal(r.rank), v_total) end,
              jsonb_build_object('href', '/leaderboard', 'rank', r.rank, 'season_id', p_season));
    end if;
    v_n := v_n + 1;
  end loop;

  update public.leaderboard_seasons set state = 'closed' where id = p_season;
  return v_n;
end;
$$;

-- Replaces the Phase 5 stub from 1100. Runs just after the boundary
-- (Monday 00:01 UTC, rescheduled below): closes every weekly season that
-- has ended, making sure the week that just ended has a season row even if
-- nobody opened one, then opens the new week. One transaction: if any step
-- fails, nothing is half-paid.
create or replace function public.job_weekly_close()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_week timestamptz := public.week_start(now());
  v_id uuid;
begin
  insert into public.leaderboard_seasons (kind, starts_at, ends_at, prize_table)
  values ('weekly', v_week - interval '7 days', v_week - interval '1 second', public.leaderboard_prize_table())
  on conflict (kind, starts_at) do nothing;

  for v_id in
    select id from public.leaderboard_seasons
     where kind = 'weekly' and state <> 'closed' and ends_at < now()
     order by starts_at
  loop
    perform public.close_weekly_season(v_id);
  end loop;

  insert into public.leaderboard_seasons (kind, starts_at, ends_at, prize_table)
  values ('weekly', v_week, v_week + interval '7 days' - interval '1 second', public.leaderboard_prize_table())
  on conflict (kind, starts_at) do nothing;

  perform public.refresh_weekly_scores();
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('es-weekly-close', '1 0 * * 1', 'select public.job_weekly_close()');
  end if;
exception when others then
  raise notice 'weekly close reschedule skipped: %', sqlerrm;
end $$;

-- ── Catalogue additions (seed.sql owns the base catalogue) ──────────────
-- Companion skins (§14.1) and the two rank rewards the weekly close awards.
-- Rank rewards are never sold.
insert into public.reward_items (slug, name, description, type, rarity, price, data, supply, requires_tier, purchasable) values
  ('skin-lumen-moonlit', 'Lumen: Moonlit', 'Lumen in cool silver moonlight.', 'companion_skin', 'common', 500,
   '{"companion":"lumen","hue":195,"saturate":0.45,"brightness":1.08}', null, 0, true),
  ('skin-fern-autumn', 'Fern: Autumn Ember', 'Fern in October colours, every leaf edged with ember.', 'companion_skin', 'uncommon', 1500,
   '{"companion":"fern","hue":-115,"saturate":1.25,"brightness":1.02}', null, 0, true),
  ('skin-rill-abyssal', 'Rill: Abyssal', 'Rill from the deep trench, lit from within.', 'companion_skin', 'rare', 4000,
   '{"companion":"rill","hue":55,"saturate":1.35,"brightness":0.9}', null, 3, true),
  ('skin-volt-aurora', 'Volt: Aurora', 'Volt charged with polar light.', 'companion_skin', 'epic', 10000,
   '{"companion":"volt","hue":135,"saturate":1.2,"brightness":1.05}', null, 4, true),
  ('frame-laurel', 'Laurel', 'Gilded leaves for a top-ten week. Never sold.', 'frame', 'epic', null,
   '{"style":"petals","colors":["#fff0b8","#d4a537"],"speed":0.2}', null, 0, false),
  ('title-weekly-champion', 'Weekly Champion', 'First place on a weekly board. Never sold.', 'title', 'legendary', null,
   '{"text":"Weekly Champion"}', null, 0, false)
on conflict (slug) do nothing;

-- ── Grants ──────────────────────────────────────────────────────────────
revoke execute on function public.fair_u32(text, text, bigint, integer, integer), public.loot_pick(jsonb, bigint, public.rarity),
                           public.active_seed_pair(uuid), public.grant_item(uuid, uuid, text), public.loot_opening_json(uuid),
                           public.leaderboard_prize_table(), public.leaderboard_prize(integer), public.ordinal(bigint),
                           public.close_weekly_season(uuid), public.job_weekly_close()
  from public, anon, authenticated;
grant execute on function public.purchase_reward(uuid, text), public.open_loot_box(uuid, text, text),
                          public.sync_my_achievements()
  to authenticated;
grant execute on function public.get_board(text, text, integer, integer) to anon, authenticated;
