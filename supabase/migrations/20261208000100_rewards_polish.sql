-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · rewards polish — duplicates pay Spark, live craft bench
-- Spec §14.1–14.2, §23.4.
--
-- A case that rolls an item the account already owns no longer silently
-- mints a spare shard: it pays roughly 40% of the item's own price in
-- Spark (never below its rarity floor), recorded on the ledger and on the
-- opening, so the reveal can state the exact conversion.
-- ════════════════════════════════════════════════════════════════════════

alter table public.loot_box_openings
  add column if not exists spark_refund integer not null default 0;

-- ── grant_item now takes the duplicate conversion ───────────────────────
-- p_duplicate_spark = 0 keeps the old behaviour (one shard of the item's
-- rarity) for achievement and season grants; cases pass the refund.

drop function if exists public.grant_item(uuid, uuid, text);

create or replace function public.grant_item(p_user uuid, p_item uuid, p_via text, p_duplicate_spark integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.reward_items;
  v_shards integer;
  v_entry public.ledger_entries;
begin
  select * into r from public.reward_items where id = p_item;
  if not found then raise exception 'item_not_found' using errcode = 'P0002'; end if;

  if exists (select 1 from public.user_inventory where user_id = p_user and item_id = p_item and quantity > 0) then
    if p_duplicate_spark > 0 then
      v_entry := public.credit_user(
        p_user, p_duplicate_spark, 'correction', 'reward_duplicate', p_item,
        'dup:' || p_user::text || ':' || p_item::text || ':' || extract(epoch from clock_timestamp())::text,
        jsonb_build_object('kind', 'case_duplicate', 'item', r.slug, 'rarity', r.rarity, 'spark', p_duplicate_spark));
      return jsonb_build_object('duplicate', true, 'spark', p_duplicate_spark, 'shards', null,
                                'balance', v_entry.balance_after);
    end if;
    insert into public.user_shards (user_id, rarity, quantity) values (p_user, r.rarity, 1)
    on conflict (user_id, rarity) do update set quantity = public.user_shards.quantity + 1
    returning quantity into v_shards;
    return jsonb_build_object('duplicate', true, 'spark', 0, 'shards',
                              jsonb_build_object('rarity', r.rarity, 'quantity', v_shards));
  end if;

  insert into public.user_inventory (user_id, item_id, acquired_via, quantity, acquired_at)
  values (p_user, p_item, p_via, 1, now())
  on conflict (user_id, item_id) do update
     set quantity = 1, acquired_via = excluded.acquired_via, acquired_at = excluded.acquired_at;
  return jsonb_build_object('duplicate', false, 'spark', 0, 'shards', null);
end;
$$;

-- ── Opening payload ─────────────────────────────────────────────────────
-- Now carries the conversion, the item's own art data and the balance, so
-- the client never has to look the drop up in a bundled catalogue.

create or replace function public.loot_opening_json(p_opening uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'opening_id', o.id,
           'box_id', o.box_item_id,
           'item', jsonb_build_object('id', r.id, 'slug', r.slug, 'name', r.name, 'description', r.description,
                                      'type', r.type, 'rarity', r.rarity, 'price', r.price, 'data', r.data),
           'duplicate', o.duplicate,
           'spark_refund', o.spark_refund,
           'price', o.price,
           'opened_at', o.opened_at,
           'fair', jsonb_build_object('seed_id', o.seed_id, 'server_seed_hash', o.server_seed_hash, 'client_seed', o.client_seed,
                                      'nonce', o.nonce, 'roll_index', o.roll_index, 'pity_floor', o.pity_floor))
    from public.loot_box_openings o
    join public.reward_items r on r.id = o.result_item_id
   where o.id = p_opening;
$$;

-- ── open_loot_box: duplicate → Spark ────────────────────────────────────
-- Same body as 1400 with two changes: the duplicate conversion amount is
-- derived from the drop, and it is stored on the opening.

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
  v_refund integer := 0;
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

  -- Duplicate conversion: ~40% of the item's shelf price, floored by rarity.
  if v_dup then
    v_refund := greatest(
      floor(coalesce(item.price, 0) * 0.4)::integer,
      case item.rarity
        when 'common' then 200 when 'uncommon' then 500 when 'rare' then 1400
        when 'epic' then 3500 when 'legendary' then 9000 else 22000 end);
  end if;

  e := public.post_ledger(v_uid, -b.price::bigint, 0, 'case_purchase', 'loot_box', v_opening, v_key,
                          jsonb_build_object('box', b.slug, 'box_name', b.name, 'result', item.slug, 'result_name', item.name,
                                             'rarity', v_rarity, 'duplicate', v_dup, 'nonce', v_nonce,
                                             'server_seed_hash', s.server_seed_hash, 'client_seed', v_client, 'pity_floor', v_floor));
  v_grant := public.grant_item(v_uid, item.id, 'loot_box', v_refund);

  insert into public.loot_box_openings (id, user_id, box_item_id, seed_id, server_seed_hash, client_seed, nonce,
                                        result_item_id, duplicate, roll_index, pity_floor, price, spark_refund)
  values (v_opening, v_uid, p_box, s.id, s.server_seed_hash, v_client, v_nonce,
          item.id, (v_grant ->> 'duplicate')::boolean, (v_pick ->> 'roll_index')::bigint, v_floor, b.price, v_refund);

  update public.user_pity
     set since_epic = case when not v_has_epic or v_rarity >= 'epic' then 0 else since_epic + 1 end,
         since_legendary = case when not v_has_legendary or v_rarity >= 'legendary' then 0 else since_legendary + 1 end
   where user_id = v_uid and box_item_id = p_box
   returning * into pt;

  select * into w from public.wallets where user_id = v_uid;

  return public.loot_opening_json(v_opening) || jsonb_build_object(
    'shards', v_grant -> 'shards',
    'spark_refund', v_refund,
    'pity', jsonb_build_object('since_epic', pt.since_epic, 'since_legendary', pt.since_legendary),
    'balance', w.balance, 'locked', w.locked, 'replayed', false);
end;
$$;

-- ── The craft bench (§23.4) ─────────────────────────────────────────────
-- 10 shards of one rarity become 1 of the next, plus a Spark co-pay.

create or replace function public.craft_reward(p_rarity public.rarity, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_order public.rarity[] := array['common','uncommon','rare','epic','legendary','mythic']::public.rarity[];
  v_idx integer;
  v_next public.rarity;
  v_copay integer;
  v_have integer;
  v_key text;
  v_e public.ledger_entries;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'invalid_idempotency_key' using errcode = '22023';
  end if;
  v_idx := array_position(v_order, p_rarity);
  if v_idx is null or v_idx >= array_length(v_order, 1) then raise exception 'cannot_craft' using errcode = '22023'; end if;
  v_next := v_order[v_idx + 1];
  v_copay := 250 * v_idx;

  v_key := 'craft:' || v_uid::text || ':' || p_idempotency_key;
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));

  select * into v_e from public.ledger_entries where idempotency_key = v_key;
  if found then
    return jsonb_build_object('from', p_rarity, 'to', v_next, 'replayed', true, 'balance', v_e.balance_after);
  end if;

  select quantity into v_have from public.user_shards
   where user_id = v_uid and rarity = p_rarity for update;
  if coalesce(v_have, 0) < 10 then raise exception 'not_enough_shards' using errcode = 'P0001'; end if;

  v_e := public.post_ledger(v_uid, -v_copay::bigint, 0, 'craft_cost', 'craft', null::uuid, v_key,
                            jsonb_build_object('from', p_rarity, 'to', v_next, 'shards', 10));

  update public.user_shards set quantity = quantity - 10 where user_id = v_uid and rarity = p_rarity;
  insert into public.user_shards (user_id, rarity, quantity) values (v_uid, v_next, 1)
  on conflict (user_id, rarity) do update set quantity = public.user_shards.quantity + 1;

  return jsonb_build_object('from', p_rarity, 'to', v_next, 'replayed', false,
                            'balance', v_e.balance_after, 'copay', v_copay);
end;
$$;

revoke execute on function public.grant_item(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.grant_item(uuid, uuid, text, integer) to service_role;
grant execute on function public.craft_reward(public.rarity, text) to authenticated;
