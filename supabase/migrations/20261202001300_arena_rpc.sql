-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1300 · the Arena: bets, seeds, perps and prediction pots
-- Spec §20. Tables live in 0600; client reads are owner-only RLS (1000).
--
-- DESIGN DECISION — where outcomes are computed.
-- Every casino outcome is a function of the server seed, which no client
-- role may ever read (fairness_seed_secrets has no grants). Re-implementing
-- the ten games in PL/pgSQL would mean two copies of the maths to keep in
-- lock-step, so outcomes are computed once, in TypeScript on the server, by
-- lib/arena — the same code the in-browser verifier runs. The server reads
-- and writes secrets only through the service-role client and calls the
-- arena_srv_* functions below with an explicit user id. Each of those
-- commits a whole step in one transaction:
--
--   arena_srv_place_bet   eligibility, active-seed row lock, nonce check and
--                         bump (strictly increasing: the caller must present
--                         the nonce it computed with), stake debit
--                         (bet_stake), bet row, payout (bet_payout, keyed by
--                         the bet id). Retries with the same idempotency key
--                         return the original bet and never move Spark twice.
--   arena_srv_round_move  one move of a stateful round (mines, tower, hi-lo,
--                         blackjack): optimistic check on the move count,
--                         extra stake for doubles and splits, settlement.
--
-- Open rounds store only public state (moves, revealed tiles, dealt cards)
-- in casino_bets.outcome; the hidden part (mine layout, deck) is re-derived
-- from the seed on every move, so nothing secret sits in a readable row. A
-- seed pair cannot be rotated, and its client seed cannot change, while a
-- round is open: either would reveal or alter the hidden layout mid-play.
--
-- Users call arena_get_seed() (commitment, client seed, nonce — never the
-- server seed), arena_set_client_seed(text) and arena_rotate_seed(), which
-- reveals the old seed and commits a new one. Perps and prediction stakes
-- involve no secret, so they are user-callable and price against the
-- oracle mark held in public.markets at acceptance (§20.3, §20.5).
--
-- Eligibility for every entry point (arena_assert_eligible): tier gate,
-- age_confirmed_at present, no active self-exclusion, not banned. Casino
-- stakes also respect casino_games.min_bet / max_bet, the tier cap in
-- app_config.casino_max_bet_by_tier, enabled games and the balance.
-- All money moves through credit_user / lock_funds / release_funds (0300).
-- ════════════════════════════════════════════════════════════════════════

-- ── Seed integrity ──────────────────────────────────────────────────────
-- The nonce only ever increases, the commitment never changes, a retired
-- pair never comes back, and a revealed seed must hash to its commitment.
create or replace function public.arena_seed_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.nonce < old.nonce then
    raise exception 'nonce_decrease' using errcode = '23514';
  end if;
  if new.server_seed_hash <> old.server_seed_hash or new.user_id <> old.user_id then
    raise exception 'seed_immutable' using errcode = '23514';
  end if;
  if not old.active and new.active then
    raise exception 'seed_retired' using errcode = '23514';
  end if;
  if new.revealed_server_seed is not null then
    if new.active then
      raise exception 'seed_still_active' using errcode = '23514';
    end if;
    if encode(extensions.digest(new.revealed_server_seed, 'sha256'), 'hex') <> new.server_seed_hash then
      raise exception 'seed_commitment_mismatch' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists fairness_seeds_guard on public.fairness_seeds;
create trigger fairness_seeds_guard
  before update on public.fairness_seeds
  for each row execute function public.arena_seed_guard();

-- ── Internal helpers ────────────────────────────────────────────────────

-- Raises a stable error code when p_user may not use an Arena feature that
-- needs p_min_tier (1 casino, 2 prediction markets, 3 perps).
create or replace function public.arena_assert_eligible(p_user uuid, p_min_tier smallint)
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare
  p public.profiles;
begin
  select * into p from public.profiles where id = p_user;
  if not found or p.deleted_at is not null then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;
  if p.banned_until is not null and p.banned_until > now() then
    raise exception 'account_restricted' using errcode = '42501';
  end if;
  if p.age_confirmed_at is null then
    raise exception 'arena_age_required' using errcode = '42501';
  end if;
  if p.self_excluded_until is not null and p.self_excluded_until > now() then
    raise exception 'arena_self_excluded' using errcode = '42501',
      detail = case when p.self_excluded_until = 'infinity'::timestamptz then 'permanent' else p.self_excluded_until::text end;
  end if;
  if p.tier < p_min_tier then
    raise exception 'arena_tier_required' using errcode = '42501', detail = p_min_tier::text;
  end if;
  return p;
end;
$$;

-- Casino max bet for a tier (§20.2), from app_config with compiled defaults.
create or replace function public.arena_max_bet(p_tier smallint)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(
    (public.cfg_json('casino_max_bet_by_tier', '{}'::jsonb) ->> p_tier::text)::bigint,
    case p_tier when 1 then 1000 when 2 then 5000 when 3 then 15000 when 4 then 50000 when 5 then 100000 else 0 end
  )::bigint;
$$;

-- Client seeds are what users type and verifiers paste, so keep them plain.
create or replace function public.arena_valid_client_seed(p_seed text)
returns boolean language sql immutable set search_path = '' as $$
  select p_seed is not null and p_seed ~ '^[A-Za-z0-9_.-]{1,64}$';
$$;

create or replace function public.arena_seed_json(s public.fairness_seeds)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'seed_id', s.id,
    'server_seed_hash', s.server_seed_hash,
    'client_seed', s.client_seed,
    'nonce', s.nonce,
    'created_at', s.created_at
  );
$$;

-- Commits a new active pair. The plaintext goes only to the secrets table.
create or replace function public.arena_new_seed(p_user uuid, p_server_seed text, p_client_seed text)
returns public.fairness_seeds language plpgsql security definer set search_path = '' as $$
declare
  s public.fairness_seeds;
begin
  if p_server_seed is null or p_server_seed !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_server_seed' using errcode = '22023';
  end if;
  if not public.arena_valid_client_seed(p_client_seed) then
    raise exception 'invalid_client_seed' using errcode = '22023';
  end if;
  insert into public.fairness_seeds (user_id, server_seed_hash, client_seed)
  values (p_user, encode(extensions.digest(p_server_seed, 'sha256'), 'hex'), p_client_seed)
  returning * into s;
  insert into public.fairness_seed_secrets (seed_id, server_seed) values (s.id, p_server_seed);
  return s;
end;
$$;

-- The caller's active pair, created on first use. Locks the row when asked.
create or replace function public.arena_active_seed(p_user uuid, p_lock boolean default false)
returns public.fairness_seeds language plpgsql security definer set search_path = '' as $$
declare
  s public.fairness_seeds;
begin
  if p_lock then
    select * into s from public.fairness_seeds where user_id = p_user and active for update;
  else
    select * into s from public.fairness_seeds where user_id = p_user and active;
  end if;
  if found then return s; end if;
  begin
    s := public.arena_new_seed(p_user, encode(extensions.gen_random_bytes(32), 'hex'), encode(extensions.gen_random_bytes(8), 'hex'));
  exception when unique_violation then
    -- Lost a race with a concurrent first call; use the winner's pair.
    select * into s from public.fairness_seeds where user_id = p_user and active;
  end;
  return s;
end;
$$;

create or replace function public.arena_has_open_round(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.casino_bets where user_id = p_user and state = 'open');
$$;

-- Retires the active pair (revealing its seed) and commits a new one.
-- The user's chosen client seed carries over unless a new one is given.
create or replace function public.arena_rotate(p_user uuid, p_server_seed text, p_client_seed text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  old public.fairness_seeds;
  v_secret text;
  nxt public.fairness_seeds;
  v_client text;
begin
  old := public.arena_active_seed(p_user, true);
  if public.arena_has_open_round(p_user) then
    raise exception 'arena_round_open' using errcode = 'P0001';
  end if;
  select server_seed into v_secret from public.fairness_seed_secrets where seed_id = old.id;
  update public.fairness_seeds
     set active = false, revealed_server_seed = v_secret, revealed_at = now()
   where id = old.id
  returning * into old;
  v_client := coalesce(p_client_seed, old.client_seed);
  nxt := public.arena_new_seed(p_user, p_server_seed, v_client);
  return jsonb_build_object(
    'revealed', public.arena_seed_json(old) || jsonb_build_object('server_seed', old.revealed_server_seed, 'revealed_at', old.revealed_at),
    'current', public.arena_seed_json(nxt)
  );
end;
$$;

create or replace function public.arena_bet_result(b public.casino_bets)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'bet_id', b.id,
    'state', b.state,
    'stake', b.stake,
    'payout', b.payout,
    'multiplier', b.multiplier,
    'seed_id', b.seed_id,
    'nonce', b.nonce,
    'created_at', b.created_at,
    'settled_at', b.settled_at,
    'balance', w.balance,
    'locked', w.locked
  )
  from public.wallets w where w.user_id = b.user_id;
$$;

-- ── User-callable: the provably-fair pair (§20.1) ───────────────────────

create or replace function public.arena_get_seed()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  return public.arena_seed_json(public.arena_active_seed(v_uid, false));
end;
$$;

create or replace function public.arena_set_client_seed(p_client_seed text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.fairness_seeds;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not public.arena_valid_client_seed(p_client_seed) then
    raise exception 'invalid_client_seed' using errcode = '22023';
  end if;
  s := public.arena_active_seed(v_uid, true);
  if public.arena_has_open_round(v_uid) then
    raise exception 'arena_round_open' using errcode = 'P0001';
  end if;
  update public.fairness_seeds set client_seed = p_client_seed where id = s.id returning * into s;
  return public.arena_seed_json(s);
end;
$$;

create or replace function public.arena_rotate_seed()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  return public.arena_rotate(v_uid, encode(extensions.gen_random_bytes(32), 'hex'), null);
end;
$$;

-- ── Service role: seeds, bets and rounds (explicit user id) ─────────────

-- The active pair including its plaintext seed, for computing outcomes on
-- the server. A missing pair is created from the server's own randomness.
create or replace function public.arena_srv_seed(p_user uuid, p_new_server_seed text default null, p_new_client_seed text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.fairness_seeds;
  v_secret text;
begin
  if p_user is null then raise exception 'user_required' using errcode = '22023'; end if;
  select * into s from public.fairness_seeds where user_id = p_user and active;
  if not found then
    if p_new_server_seed is null then
      s := public.arena_active_seed(p_user, false);
    else
      begin
        s := public.arena_new_seed(p_user, p_new_server_seed,
               coalesce(p_new_client_seed, encode(extensions.gen_random_bytes(8), 'hex')));
      exception when unique_violation then
        select * into s from public.fairness_seeds where user_id = p_user and active;
      end;
    end if;
  end if;
  select server_seed into v_secret from public.fairness_seed_secrets where seed_id = s.id;
  return public.arena_seed_json(s) || jsonb_build_object('server_seed', v_secret);
end;
$$;

create or replace function public.arena_srv_rotate_seed(p_user uuid, p_server_seed text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null then raise exception 'user_required' using errcode = '22023'; end if;
  return public.arena_rotate(p_user, p_server_seed, null);
end;
$$;

-- One bet, atomically. p_state 'settled' for instant games (payout known),
-- 'open' for the first step of a stateful round (payout 0 unless the deal
-- itself settles, e.g. a natural in blackjack, which arrives as 'settled').
create or replace function public.arena_srv_place_bet(
  p_user uuid,
  p_game text,
  p_seed uuid,
  p_nonce bigint,
  p_stake bigint,
  p_params jsonb,
  p_outcome jsonb,
  p_state text,
  p_payout bigint,
  p_multiplier numeric,
  p_idempotency_key text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  e public.ledger_entries;
  b public.casino_bets;
  g public.casino_games;
  p public.profiles;
  s public.fairness_seeds;
  v_balance bigint;
  v_cap bigint;
begin
  if p_user is null then raise exception 'user_required' using errcode = '22023'; end if;

  -- A retried request returns the bet it already placed.
  if p_idempotency_key is not null then
    if char_length(p_idempotency_key) > 80 then raise exception 'invalid_idempotency_key' using errcode = '22023'; end if;
    v_key := 'bet:' || p_user::text || ':' || p_idempotency_key;
    select * into e from public.ledger_entries where idempotency_key = v_key || ':stake';
    if found then
      select * into b from public.casino_bets where id = e.ref_id;
      return public.arena_bet_result(b) || jsonb_build_object('replayed', true);
    end if;
  end if;

  if p_state is null or p_state not in ('open', 'settled') then raise exception 'invalid_state' using errcode = '22023'; end if;
  if p_stake is null or p_stake <= 0 then raise exception 'invalid_stake' using errcode = '22023'; end if;
  if coalesce(p_payout, 0) < 0 or (p_state = 'open' and coalesce(p_payout, 0) <> 0) then
    raise exception 'invalid_payout' using errcode = '22023';
  end if;

  p := public.arena_assert_eligible(p_user, 1::smallint);

  select * into g from public.casino_games where slug = p_game;
  if not found then raise exception 'game_not_found' using errcode = 'P0002'; end if;
  if not g.enabled then raise exception 'game_disabled' using errcode = 'P0001'; end if;
  v_cap := least(g.max_bet::bigint, public.arena_max_bet(p.tier));
  if p_stake < g.min_bet then raise exception 'bet_below_min' using errcode = '22023', detail = g.min_bet::text; end if;
  if p_stake > v_cap then raise exception 'bet_above_max' using errcode = '22023', detail = v_cap::text; end if;

  select balance into v_balance from public.wallets where user_id = p_user;
  if coalesce(v_balance, 0) < p_stake then raise exception 'insufficient_funds' using errcode = 'P0001'; end if;

  -- The seed row lock serialises every bet of this user.
  -- The outcome was computed from (seed, client seed, nonce); all three must
  -- still be current, or the bet would not match its own record.
  select * into s from public.fairness_seeds where user_id = p_user and active for update;
  if not found or s.id <> p_seed or (p_params ->> 'client_seed') is distinct from s.client_seed then
    raise exception 'seed_changed' using errcode = '40001';
  end if;
  if s.nonce <> p_nonce then raise exception 'nonce_conflict' using errcode = '40001'; end if;
  if p_state = 'open' and exists (select 1 from public.casino_bets where user_id = p_user and game_id = g.id and state = 'open') then
    raise exception 'arena_round_open' using errcode = 'P0001';
  end if;
  update public.fairness_seeds set nonce = nonce + 1 where id = s.id;

  insert into public.casino_bets (user_id, game_id, seed_id, nonce, stake, params, outcome, payout, multiplier, state, settled_at)
  values (
    p_user, g.id, s.id, p_nonce, p_stake,
    p_params,
    coalesce(p_outcome, '{}'::jsonb),
    case when p_state = 'settled' then coalesce(p_payout, 0) else 0 end,
    case when p_state = 'settled' then coalesce(p_multiplier, 0) else 0 end,
    p_state,
    case when p_state = 'settled' then now() end
  )
  returning * into b;

  perform public.credit_user(p_user, -p_stake, 'bet_stake', 'bet', b.id,
    coalesce(v_key, 'bet:' || b.id::text) || ':stake',
    jsonb_build_object('game', g.slug, 'nonce', p_nonce));
  if p_state = 'settled' and coalesce(p_payout, 0) > 0 then
    perform public.credit_user(p_user, p_payout, 'bet_payout', 'bet', b.id, 'bet:' || b.id::text || ':payout',
      jsonb_build_object('game', g.slug, 'multiplier', p_multiplier));
  end if;

  return public.arena_bet_result(b);
end;
$$;

-- An open round with the plaintext seed it was dealt from, for replaying.
create or replace function public.arena_srv_round(p_user uuid, p_bet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  b public.casino_bets;
  v_slug text;
  v_secret text;
  v_hash text;
begin
  select * into b from public.casino_bets where id = p_bet and user_id = p_user;
  if not found then raise exception 'bet_not_found' using errcode = 'P0002'; end if;
  select slug into v_slug from public.casino_games where id = b.game_id;
  select k.server_seed, s.server_seed_hash into v_secret, v_hash
    from public.fairness_seeds s join public.fairness_seed_secrets k on k.seed_id = s.id
   where s.id = b.seed_id;
  return jsonb_build_object(
    'bet_id', b.id, 'game', v_slug, 'state', b.state, 'stake', b.stake, 'params', b.params,
    'outcome', b.outcome, 'nonce', b.nonce, 'seed_id', b.seed_id, 'server_seed', v_secret,
    'server_seed_hash', v_hash, 'created_at', b.created_at
  );
end;
$$;

-- One move of a stateful round. p_moves is the number of moves the caller
-- replayed; the new outcome must carry exactly one more.
create or replace function public.arena_srv_round_move(
  p_user uuid,
  p_bet uuid,
  p_moves integer,
  p_outcome jsonb,
  p_extra_stake bigint,
  p_state text,
  p_payout bigint,
  p_multiplier numeric
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b public.casino_bets;
  v_slug text;
  v_extra bigint := coalesce(p_extra_stake, 0);
begin
  if p_user is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_state is null or p_state not in ('open', 'settled') then raise exception 'invalid_state' using errcode = '22023'; end if;
  if v_extra < 0 or coalesce(p_payout, 0) < 0 or (p_state = 'open' and coalesce(p_payout, 0) <> 0) then
    raise exception 'invalid_payout' using errcode = '22023';
  end if;
  if p_outcome is null or jsonb_typeof(p_outcome -> 'moves') <> 'array' or jsonb_array_length(p_outcome -> 'moves') <> p_moves + 1 then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;

  select * into b from public.casino_bets where id = p_bet and user_id = p_user for update;
  if not found then raise exception 'bet_not_found' using errcode = 'P0002'; end if;
  if b.state <> 'open' then raise exception 'round_not_open' using errcode = 'P0001'; end if;
  if coalesce(jsonb_array_length(case when jsonb_typeof(b.outcome -> 'moves') = 'array' then b.outcome -> 'moves' end), 0) <> p_moves then
    raise exception 'round_conflict' using errcode = '40001';
  end if;
  select slug into v_slug from public.casino_games where id = b.game_id;

  -- Finishing a round is always allowed; adding Spark to it (a double or a
  -- split) is a new wager and needs full eligibility.
  if v_extra > 0 then
    perform public.arena_assert_eligible(p_user, 1::smallint);
    perform public.credit_user(p_user, -v_extra, 'bet_stake', 'bet', b.id,
      'bet:' || b.id::text || ':stake:' || (p_moves + 1)::text,
      jsonb_build_object('game', v_slug, 'move', p_moves + 1));
  end if;

  update public.casino_bets
     set stake = stake + v_extra,
         outcome = p_outcome,
         state = p_state,
         payout = case when p_state = 'settled' then coalesce(p_payout, 0) else 0 end,
         multiplier = case when p_state = 'settled' then coalesce(p_multiplier, 0) else 0 end,
         settled_at = case when p_state = 'settled' then now() end
   where id = b.id
  returning * into b;

  if p_state = 'settled' and coalesce(p_payout, 0) > 0 then
    perform public.credit_user(p_user, p_payout, 'bet_payout', 'bet', b.id, 'bet:' || b.id::text || ':payout',
      jsonb_build_object('game', v_slug, 'multiplier', p_multiplier));
  end if;
  return public.arena_bet_result(b);
end;
$$;

-- ── Prediction markets (§20.4) ──────────────────────────────────────────

-- Live pools per outcome. Parimutuel odds are public by design; individual
-- stakes stay private (prediction_stakes is owner-only under RLS).
create or replace function public.arena_market_pools()
returns table (market_id uuid, outcome text, pool bigint, stakers integer)
language sql stable security definer set search_path = '' as $$
  select ps.market_id, ps.outcome, sum(ps.amount)::bigint, count(distinct ps.user_id)::integer
    from public.prediction_stakes ps
    join public.prediction_markets m on m.id = ps.market_id
   where m.state in ('open', 'closed')
   group by ps.market_id, ps.outcome;
$$;

create or replace function public.arena_pools_json(p_market uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(outcome, pool), '{}'::jsonb)
    from (select outcome, sum(amount)::bigint as pool from public.prediction_stakes where market_id = p_market group by outcome) t;
$$;

create or replace function public.arena_place_stake(p_market uuid, p_outcome text, p_amount bigint, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  p public.profiles;
  m public.prediction_markets;
  st public.prediction_stakes;
  e public.ledger_entries;
  v_key text;
  v_cap bigint;
  w public.wallets;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_idempotency_key is not null then
    if char_length(p_idempotency_key) > 80 then raise exception 'invalid_idempotency_key' using errcode = '22023'; end if;
    v_key := 'stake:' || v_uid::text || ':' || p_idempotency_key;
    select * into e from public.ledger_entries where idempotency_key = v_key;
    if found then
      select * into st from public.prediction_stakes where id = e.ref_id;
      select * into w from public.wallets where user_id = v_uid;
      return jsonb_build_object('stake_id', st.id, 'market_id', st.market_id, 'outcome', st.outcome, 'amount', st.amount,
        'balance', w.balance, 'locked', w.locked, 'pools', public.arena_pools_json(st.market_id), 'replayed', true);
    end if;
  end if;

  p := public.arena_assert_eligible(v_uid, 2::smallint);
  v_cap := public.arena_max_bet(p.tier);
  if p_amount is null or p_amount < 10 then raise exception 'stake_below_min' using errcode = '22023', detail = '10'; end if;
  if p_amount > v_cap then raise exception 'stake_above_max' using errcode = '22023', detail = v_cap::text; end if;

  -- The market row lock serialises pool updates and the close check.
  select * into m from public.prediction_markets where id = p_market for update;
  if not found then raise exception 'market_not_found' using errcode = 'P0002'; end if;
  if m.state <> 'open' or m.closes_at <= now() then raise exception 'market_closed' using errcode = 'P0001'; end if;
  if not exists (select 1 from jsonb_array_elements(m.outcomes) o where o ->> 'key' = p_outcome) then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;

  insert into public.prediction_stakes (market_id, user_id, outcome, amount)
  values (p_market, v_uid, p_outcome, p_amount)
  returning * into st;
  perform public.lock_funds(v_uid, p_amount, 'market_stake', 'prediction_stake', st.id,
    coalesce(v_key, 'stake:' || st.id::text),
    jsonb_build_object('market_id', p_market, 'outcome', p_outcome));
  update public.prediction_markets set total_pool = total_pool + p_amount where id = p_market;

  select * into w from public.wallets where user_id = v_uid;
  return jsonb_build_object('stake_id', st.id, 'market_id', st.market_id, 'outcome', st.outcome, 'amount', st.amount,
    'balance', w.balance, 'locked', w.locked, 'pools', public.arena_pools_json(p_market));
end;
$$;

-- Settlement against the source declared at creation (§20.4). p_winner null
-- voids the market. Mirrors settleMarket() in lib/arena/parimutuel.ts:
--   payout = floor(a · T · (1 − r) / W); refunds (no rake) when voided,
--   single-sided, or when nobody backed the winner.
create or replace function public.arena_resolve_market(p_market uuid, p_winner text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.prediction_markets;
  st public.prediction_stakes;
  v_total bigint;
  v_win bigint;
  v_sided integer;
  v_bps bigint;
  v_payout bigint;
  v_paid bigint := 0;
  v_reason text := 'resolved';
  v_key text;
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into m from public.prediction_markets where id = p_market for update;
  if not found then raise exception 'market_not_found' using errcode = 'P0002'; end if;
  if m.state in ('resolved', 'voided') then raise exception 'market_settled' using errcode = 'P0001'; end if;
  if m.closes_at > now() and p_winner is not null then raise exception 'market_still_open' using errcode = 'P0001'; end if;
  if p_winner is not null and not exists (select 1 from jsonb_array_elements(m.outcomes) o where o ->> 'key' = p_winner) then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;

  select coalesce(sum(amount), 0)::bigint, count(distinct outcome)::integer into v_total, v_sided
    from public.prediction_stakes where market_id = p_market;
  select coalesce(sum(amount), 0)::bigint into v_win from public.prediction_stakes where market_id = p_market and outcome = p_winner;
  v_bps := round(m.rake * 10000)::bigint;
  if p_winner is null then v_reason := 'void';
  elsif v_sided <= 1 then v_reason := 'single_sided';
  elsif v_win = 0 then v_reason := 'no_winner';
  end if;

  for st in select * from public.prediction_stakes where market_id = p_market order by created_at, id for update loop
    v_key := 'settle:' || st.id::text;
    if v_reason <> 'resolved' then
      v_payout := st.amount;
      perform public.release_funds(st.user_id, st.amount, st.amount, 'market_refund', 'prediction_stake', st.id, v_key,
        jsonb_build_object('market_id', p_market, 'reason', v_reason));
    elsif st.outcome = p_winner then
      v_payout := floor(st.amount::numeric * v_total * (10000 - v_bps) / (v_win::numeric * 10000))::bigint;
      perform public.release_funds(st.user_id, st.amount, least(v_payout, st.amount), 'market_payout', 'prediction_stake', st.id, v_key,
        jsonb_build_object('market_id', p_market, 'outcome', st.outcome));
      if v_payout > st.amount then
        perform public.credit_user(st.user_id, v_payout - st.amount, 'market_payout', 'prediction_stake', st.id, v_key || ':win',
          jsonb_build_object('market_id', p_market, 'outcome', st.outcome));
      end if;
    else
      v_payout := 0;
      perform public.release_funds(st.user_id, st.amount, 0, 'market_stake', 'prediction_stake', st.id, v_key,
        jsonb_build_object('market_id', p_market, 'outcome', st.outcome, 'settled', 'lost'));
    end if;
    update public.prediction_stakes set payout = v_payout where id = st.id;
    v_paid := v_paid + v_payout;
    insert into public.notifications (user_id, kind, title, body, data)
    values (st.user_id, 'arena',
      case when v_reason <> 'resolved' then 'Prediction refunded' when v_payout > 0 then 'Your prediction paid out' else 'Prediction settled' end,
      left(m.question, 180),
      jsonb_build_object('href', '/arena?tab=markets', 'market_id', p_market, 'payout', v_payout));
  end loop;

  update public.prediction_markets
     set state = case when v_reason = 'resolved' then 'resolved' else 'voided' end,
         winning_outcome = case when v_reason = 'resolved' then p_winner end,
         resolved_by = auth.uid(), resolved_at = now(), resolution_note = p_note
   where id = p_market;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
  values (auth.uid(), 'arena.market.resolve', 'prediction_market', p_market::text,
          jsonb_build_object('winner', p_winner, 'reason', v_reason, 'total', v_total, 'paid', v_paid));

  return jsonb_build_object(
    'status', case when v_reason = 'resolved' then 'paid' else 'refunded' end,
    'reason', v_reason, 'total', v_total, 'winning_pool', case when v_reason = 'resolved' then v_win else 0 end,
    'paid', v_paid,
    'rake', case when v_reason = 'resolved' then (v_total * v_bps) / 10000 else 0 end
  );
end;
$$;

-- ── Perpetual futures (§20.3) ───────────────────────────────────────────

-- Tiered maintenance margin, mirroring PERP_MMR_TIERS in lib/arena/perps.ts.
create or replace function public.arena_perp_mmr(p_leverage integer)
returns numeric language sql immutable set search_path = '' as $$
  select case when p_leverage <= 10 then 0.005 when p_leverage <= 15 then 0.01 when p_leverage <= 20 then 0.015
              when p_leverage <= 22 then 0.02 else 0.025 end::numeric;
$$;

-- Settles a position at p_price. p_how: closed | take_profit | stop_loss |
-- liquidated. Credits are floored and fees rounded up (lib/arena/perps.ts);
-- a liquidated margin is forfeited, never credited back.
create or replace function public.arena_settle_perp(p_position uuid, p_price numeric, p_how text)
returns public.perp_positions language plpgsql security definer set search_path = '' as $$
declare
  pos public.perp_positions;
  v_move numeric;
  v_pnl numeric;
  v_credit bigint;
  v_fee bigint := 0;
  v_balance bigint;
  v_meta jsonb;
  v_symbol text;
  v_key text;
begin
  if p_how not in ('closed', 'take_profit', 'stop_loss', 'liquidated') then raise exception 'invalid_close' using errcode = '22023'; end if;
  select * into pos from public.perp_positions where id = p_position for update;
  if not found then raise exception 'position_not_found' using errcode = 'P0002'; end if;
  if pos.state <> 'open' then raise exception 'position_closed' using errcode = 'P0001'; end if;
  select symbol into v_symbol from public.markets where id = pos.market_id;
  v_key := 'perp:' || pos.id::text;
  v_move := (p_price - pos.entry_price) / pos.entry_price;
  v_pnl := pos.notional * (case when pos.side = 'long' then v_move else -v_move end);
  v_meta := jsonb_build_object('symbol', v_symbol, 'side', pos.side, 'leverage', pos.leverage,
                               'entry_price', pos.entry_price, 'exit_price', p_price, 'how', p_how);

  if p_how = 'liquidated' then
    perform public.release_funds(pos.user_id, pos.margin, 0, 'perp_liquidation', 'perp', pos.id, v_key || ':settle', v_meta);
    update public.perp_positions
       set state = 'liquidated', mark_price = p_price, realised_pnl = -pos.margin, unrealised_pnl = 0, closed_at = now()
     where id = pos.id returning * into pos;
    insert into public.notifications (user_id, kind, title, body, data)
    values (pos.user_id, 'arena', 'Position liquidated',
            format('Your %s× %s %s hit its liquidation price of %s.', pos.leverage, v_symbol, pos.side, round(pos.liq_price, 4)),
            jsonb_build_object('href', '/arena?tab=perps', 'position_id', pos.id));
    return pos;
  end if;

  v_credit := greatest(0, floor(pos.margin + v_pnl))::bigint;
  perform public.release_funds(pos.user_id, pos.margin, least(v_credit, pos.margin), 'perp_pnl', 'perp', pos.id, v_key || ':settle',
    v_meta || jsonb_build_object('pnl', round(v_pnl, 4)));
  if v_credit > pos.margin then
    perform public.credit_user(pos.user_id, v_credit - pos.margin, 'perp_pnl', 'perp', pos.id, v_key || ':profit', v_meta);
  end if;
  -- Close fee: 0.05% of notional rounded up, never more than the wallet holds,
  -- so closing can't fail for want of spendable Spark.
  select balance into v_balance from public.wallets where user_id = pos.user_id;
  v_fee := least((pos.notional * 5 + 9999) / 10000, coalesce(v_balance, 0));
  if v_fee > 0 then
    perform public.credit_user(pos.user_id, -v_fee, 'perp_fee', 'perp', pos.id, v_key || ':close-fee', v_meta);
  end if;
  update public.perp_positions
     set state = 'closed', mark_price = p_price, realised_pnl = v_credit - pos.margin, unrealised_pnl = 0,
         fees_paid = fees_paid + v_fee, closed_at = now()
   where id = pos.id returning * into pos;
  return pos;
end;
$$;

create or replace function public.arena_position_json(pos public.perp_positions)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(pos) || jsonb_build_object('symbol', m.symbol, 'balance', w.balance, 'locked', w.locked)
    from public.markets m, public.wallets w
   where m.id = pos.market_id and w.user_id = pos.user_id;
$$;

create or replace function public.arena_open_perp(
  p_market uuid,
  p_side text,
  p_margin bigint,
  p_leverage integer,
  p_take_profit numeric default null,
  p_stop_loss numeric default null,
  p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  p public.profiles;
  m public.markets;
  pos public.perp_positions;
  e public.ledger_entries;
  v_key text;
  v_cap bigint;
  v_price numeric;
  v_notional bigint;
  v_mmr numeric;
  v_liq numeric;
  v_fee bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_idempotency_key is not null then
    if char_length(p_idempotency_key) > 80 then raise exception 'invalid_idempotency_key' using errcode = '22023'; end if;
    v_key := 'perp:' || v_uid::text || ':' || p_idempotency_key;
    select * into e from public.ledger_entries where idempotency_key = v_key || ':margin';
    if found then
      select * into pos from public.perp_positions where id = e.ref_id;
      return public.arena_position_json(pos) || jsonb_build_object('replayed', true);
    end if;
  end if;

  p := public.arena_assert_eligible(v_uid, 3::smallint);
  if p_side is null or p_side not in ('long', 'short') then raise exception 'invalid_side' using errcode = '22023'; end if;
  if p_leverage is null or p_leverage < 1 or p_leverage > 25 then raise exception 'invalid_leverage' using errcode = '22023'; end if;
  v_cap := public.arena_max_bet(p.tier);
  if p_margin is null or p_margin < 10 then raise exception 'margin_below_min' using errcode = '22023', detail = '10'; end if;
  if p_margin > v_cap then raise exception 'margin_above_max' using errcode = '22023', detail = v_cap::text; end if;

  select * into m from public.markets where id = p_market;
  if not found or not m.enabled then raise exception 'market_not_found' using errcode = 'P0002'; end if;
  -- The entry is the mark the server holds at acceptance; never a stale one.
  if m.updated_at < now() - interval '2 minutes' then raise exception 'price_stale' using errcode = 'P0001'; end if;
  v_price := m.price;
  v_notional := p_margin * p_leverage;
  v_mmr := public.arena_perp_mmr(p_leverage);
  v_liq := case when p_side = 'long' then v_price * (1 - 1.0 / p_leverage + v_mmr) else v_price * (1 + 1.0 / p_leverage - v_mmr) end;
  v_fee := (v_notional * 5 + 9999) / 10000;

  if p_take_profit is not null and ((p_side = 'long' and p_take_profit <= v_price) or (p_side = 'short' and p_take_profit >= v_price)) then
    raise exception 'invalid_take_profit' using errcode = '22023';
  end if;
  if p_stop_loss is not null and ((p_side = 'long' and (p_stop_loss >= v_price or p_stop_loss <= v_liq))
                               or (p_side = 'short' and (p_stop_loss <= v_price or p_stop_loss >= v_liq))) then
    raise exception 'invalid_stop_loss' using errcode = '22023';
  end if;

  insert into public.perp_positions (user_id, market_id, side, margin, leverage, notional, entry_price, liq_price, mark_price,
                                     take_profit, stop_loss, fees_paid)
  values (v_uid, m.id, p_side, p_margin, p_leverage, v_notional, v_price, v_liq, v_price, p_take_profit, p_stop_loss, v_fee)
  returning * into pos;
  perform public.lock_funds(v_uid, p_margin, 'perp_margin', 'perp', pos.id, coalesce(v_key, 'perp:' || pos.id::text) || ':margin',
    jsonb_build_object('symbol', m.symbol, 'side', p_side, 'leverage', p_leverage, 'entry_price', v_price));
  perform public.credit_user(v_uid, -v_fee, 'perp_fee', 'perp', pos.id, 'perp:' || pos.id::text || ':open-fee',
    jsonb_build_object('symbol', m.symbol, 'notional', v_notional));
  return public.arena_position_json(pos);
end;
$$;

-- Closes at the current mark. A position whose mark has already crossed its
-- liquidation price is liquidated instead: the sweep would have taken it.
create or replace function public.arena_close_perp(p_position uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  pos public.perp_positions;
  m public.markets;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select * into pos from public.perp_positions where id = p_position and user_id = v_uid for update;
  if not found then raise exception 'position_not_found' using errcode = 'P0002'; end if;
  if pos.state <> 'open' then raise exception 'position_closed' using errcode = 'P0001'; end if;
  select * into m from public.markets where id = pos.market_id;
  if m.updated_at < now() - interval '2 minutes' then raise exception 'price_stale' using errcode = 'P0001'; end if;
  if (pos.side = 'long' and m.price <= pos.liq_price) or (pos.side = 'short' and m.price >= pos.liq_price) then
    pos := public.arena_settle_perp(pos.id, m.price, 'liquidated');
  else
    pos := public.arena_settle_perp(pos.id, m.price, 'closed');
  end if;
  return public.arena_position_json(pos);
end;
$$;

-- ── Oracle ticks (§20.5), service role ──────────────────────────────────
-- The tick worker computes prices with lib/arena/oracle.ts and posts them
-- here as [{t: epoch ms, p: price, v: volume}]. One call folds the ticks into
-- every candle interval, moves the mark, and runs the liquidation, stop-loss
-- and take-profit sweep against each tick in order — so a wick that touched
-- a liquidation price liquidates even if the last tick recovered.
create or replace function public.arena_oracle_tick(p_market uuid, p_ticks jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.markets;
  v_since bigint;
  v_ts bigint[];
  v_px numeric[];
  v_n integer;
  pos public.perp_positions;
  i integer;
  v_hit integer;
  v_how text;
  v_liquidated integer := 0;
  v_closed integer := 0;
  v_move numeric;
begin
  if p_ticks is null or jsonb_typeof(p_ticks) <> 'array' then raise exception 'invalid_ticks' using errcode = '22023'; end if;
  select * into m from public.markets where id = p_market for update;
  if not found then raise exception 'market_not_found' using errcode = 'P0002'; end if;
  v_since := floor(extract(epoch from m.updated_at) * 1000)::bigint;

  select array_agg(t order by t), array_agg(px order by t) into v_ts, v_px
    from (select (x ->> 't')::bigint as t, (x ->> 'p')::numeric as px
            from jsonb_array_elements(p_ticks) as x
           where (x ->> 'p')::numeric > 0 and (x ->> 't')::bigint > v_since) q;
  v_n := coalesce(array_length(v_px, 1), 0);
  if v_n = 0 then
    return jsonb_build_object('price', m.price, 'ticks', 0, 'liquidated', 0, 'closed', 0);
  end if;

  insert into public.market_candles as mc (market_id, interval, ts, o, h, l, c, v)
  select p_market, iv.name, to_timestamp((q.t / iv.ms * iv.ms) / 1000.0),
         (array_agg(q.px order by q.t))[1], max(q.px), min(q.px), (array_agg(q.px order by q.t desc))[1], sum(q.v)
    from (select (x ->> 't')::bigint as t, (x ->> 'p')::numeric as px, coalesce((x ->> 'v')::numeric, 0) as v
            from jsonb_array_elements(p_ticks) as x
           where (x ->> 'p')::numeric > 0 and (x ->> 't')::bigint > v_since) q
   cross join (values ('1m', 60000::bigint), ('5m', 300000::bigint), ('15m', 900000::bigint),
                      ('1h', 3600000::bigint), ('4h', 14400000::bigint), ('1d', 86400000::bigint)) as iv(name, ms)
   group by iv.name, q.t / iv.ms * iv.ms
  on conflict (market_id, interval, ts) do update
     set h = greatest(mc.h, excluded.h), l = least(mc.l, excluded.l), c = excluded.c, v = mc.v + excluded.v;

  update public.markets
     set prev_price = price, price = v_px[v_n], updated_at = to_timestamp(v_ts[v_n] / 1000.0)
   where id = p_market;

  for pos in select * from public.perp_positions where market_id = p_market and state = 'open' order by opened_at loop
    v_hit := null;
    v_how := null;
    for i in 1..v_n loop
      if (pos.side = 'long' and v_px[i] <= pos.liq_price) or (pos.side = 'short' and v_px[i] >= pos.liq_price) then
        v_hit := i; v_how := 'liquidated'; exit;
      elsif pos.stop_loss is not null and ((pos.side = 'long' and v_px[i] <= pos.stop_loss) or (pos.side = 'short' and v_px[i] >= pos.stop_loss)) then
        v_hit := i; v_how := 'stop_loss'; exit;
      elsif pos.take_profit is not null and ((pos.side = 'long' and v_px[i] >= pos.take_profit) or (pos.side = 'short' and v_px[i] <= pos.take_profit)) then
        v_hit := i; v_how := 'take_profit'; exit;
      end if;
    end loop;
    if v_how is not null then
      perform public.arena_settle_perp(pos.id, v_px[v_hit], v_how);
      if v_how = 'liquidated' then v_liquidated := v_liquidated + 1; else v_closed := v_closed + 1; end if;
    else
      v_move := (v_px[v_n] - pos.entry_price) / pos.entry_price;
      update public.perp_positions
         set mark_price = v_px[v_n],
             unrealised_pnl = floor(pos.notional * (case when pos.side = 'long' then v_move else -v_move end))::bigint
       where id = pos.id;
    end if;
  end loop;

  return jsonb_build_object('price', v_px[v_n], 'ticks', v_n, 'liquidated', v_liquidated, 'closed', v_closed);
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────
-- Internal helpers: nobody but the definer.
revoke execute on function
  public.arena_seed_guard(),
  public.arena_assert_eligible(uuid, smallint),
  public.arena_max_bet(smallint),
  public.arena_new_seed(uuid, text, text),
  public.arena_active_seed(uuid, boolean),
  public.arena_has_open_round(uuid),
  public.arena_rotate(uuid, text, text),
  public.arena_bet_result(public.casino_bets),
  public.arena_pools_json(uuid),
  public.arena_settle_perp(uuid, numeric, text),
  public.arena_position_json(public.perp_positions),
  public.arena_valid_client_seed(text),
  public.arena_perp_mmr(integer),
  public.arena_seed_json(public.fairness_seeds)
  from public, anon, authenticated;

-- Server-only entry points (they return or accept plaintext seeds, or trust
-- the caller's computed outcome): the service role only.
revoke execute on function
  public.arena_srv_seed(uuid, text, text),
  public.arena_srv_rotate_seed(uuid, text),
  public.arena_srv_place_bet(uuid, text, uuid, bigint, bigint, jsonb, jsonb, text, bigint, numeric, text),
  public.arena_srv_round(uuid, uuid),
  public.arena_srv_round_move(uuid, uuid, integer, jsonb, bigint, text, bigint, numeric),
  public.arena_oracle_tick(uuid, jsonb)
  from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function
      public.arena_srv_seed(uuid, text, text),
      public.arena_srv_rotate_seed(uuid, text),
      public.arena_srv_place_bet(uuid, text, uuid, bigint, bigint, jsonb, jsonb, text, bigint, numeric, text),
      public.arena_srv_round(uuid, uuid),
      public.arena_srv_round_move(uuid, uuid, integer, jsonb, bigint, text, bigint, numeric),
      public.arena_oracle_tick(uuid, jsonb)
      to service_role';
  end if;
end $$;

-- Public pools (parimutuel odds are published by design).
grant execute on function public.arena_market_pools() to anon, authenticated;

-- Signed-in actions; each acts on auth.uid() only.
grant execute on function public.arena_get_seed(), public.arena_set_client_seed(text), public.arena_rotate_seed(),
                          public.arena_place_stake(uuid, text, bigint, text),
                          public.arena_open_perp(uuid, text, bigint, integer, numeric, numeric, text),
                          public.arena_close_perp(uuid),
                          public.arena_resolve_market(uuid, text, text)
  to authenticated;

-- ── Extra pots (spec §20.4 examples); idempotent ────────────────────────
insert into public.prediction_markets (question, description, category, outcomes, closes_at, resolves_at, resolution_source)
select 'Will global renewable capacity additions exceed 500 GW in 2027?',
       'Resolves Yes if total renewable capacity added worldwide during calendar year 2027 is above 500 GW.',
       'energy', '[{"key":"yes","label":"Yes"},{"key":"no","label":"No"}]',
       timestamptz '2027-06-30 23:59:59+00', timestamptz '2028-04-30 12:00:00+00',
       'IRENA Renewable Capacity Statistics 2028: total capacity added in 2027'
where not exists (select 1 from public.prediction_markets where question = 'Will global renewable capacity additions exceed 500 GW in 2027?');

insert into public.prediction_markets (question, description, category, outcomes, closes_at, resolves_at, resolution_source)
select 'Will the community verify 250,000 tasks in December?',
       'Resolves Yes if EcoSpark members have 250,000 or more verified tasks between 1 and 31 December 2026 (UTC).',
       'community', '[{"key":"yes","label":"Yes"},{"key":"no","label":"No"}]',
       timestamptz '2026-12-20 23:59:59+00', timestamptz '2027-01-01 12:00:00+00',
       'Verified user_tasks between 2026-12-01 and 2026-12-31 UTC, as published on the EcoSpark impact page'
where not exists (select 1 from public.prediction_markets where question = 'Will the community verify 250,000 tasks in December?');

insert into public.prediction_markets (question, description, category, outcomes, closes_at, resolves_at, resolution_source)
select 'Which eco-index ends December with the biggest gain?',
       'Compares each index''s closing mark on 31 December with its 1 December open.',
       'arena', '[{"key":"renew","label":"RENEW"},{"key":"carbon","label":"CARBON"},{"key":"biodiv","label":"BIODIV"}]',
       timestamptz '2026-12-15 23:59:59+00', timestamptz '2027-01-01 00:30:00+00',
       'markets.price for RENEW, CARBON and BIODIV at 2026-12-31 23:59:59 UTC against each 1d candle open on 2026-12-01'
where not exists (select 1 from public.prediction_markets where question = 'Which eco-index ends December with the biggest gain?');
