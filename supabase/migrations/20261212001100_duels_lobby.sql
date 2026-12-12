-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 12120011 · Duels: a public lobby, and the first to finish
--
-- Spec §23.2.
--
-- Until now a duel only existed as "higher verified score over a fixed
-- window": create_duel took a 24/72/168-hour clock, settle_duel refused to
-- run before ends_at, and job_settle_duels only picked up rows whose ends_at
-- had already passed. The pot therefore always waited for the horn — a full
-- day, even when one side had already done the work.
--
-- This migration adds the two missing pieces:
--
--   1. A lobby. A member can post a custom duel — a title, an objective, a
--      skill tag, a difficulty, a stake and a window — publicly, where anyone
--      can take it. is_public marks those rows; the read policy shows them to
--      signed-in members who aren't blocked.
--   2. Instant settlement. A trigger on user_tasks fires wherever a task is
--      verified (self-declared, timed, quiz, AI photo and human review all go
--      through it) and calls duel_on_verified(), which claims the duel for
--      the finisher inside the very transaction that paid them for the task.
--      duel_claim() is the single award path and its conditional UPDATE,
--      guarded on state = 'active', is the race: whoever lands it first wins,
--      and the second completion matches no row and pays nothing.
--
-- The deadline still earns its keep. If nobody finished, duel_settle() pays
-- the higher verified score (or refunds a dead heat) exactly as before, and
-- get_duels() sweeps the caller's past-due duels on read so the board is
-- never stale while the job is between ticks.
--
-- Callable RPCs (granted to authenticated at the end): create_lobby_duel,
-- get_duel_lobby, plus the existing create_duel / accept_duel, which now
-- understand the public flag. Internal helpers — duel_claim, duel_settle_due,
-- duel_on_verified, duel_task_progress — are revoked from clients.
-- ════════════════════════════════════════════════════════════════════════

-- ── 1. The lobby shape ──────────────────────────────────────────────────
-- A custom duel carries its own words. Title and objective are what the
-- lobby card reads; skill and difficulty are the matchmaking handles.
alter table public.duels
  add column if not exists is_public   boolean not null default false,
  add column if not exists title       text,
  add column if not exists objective   text,
  add column if not exists skill       text,
  add column if not exists difficulty   smallint;

-- Windows now start at an hour: a custom duel is often a lunch-break race,
-- not a week-long league. Existing 24/72/168 rows stay valid.
alter table public.duels drop constraint if exists duels_duration_hours_check;
alter table public.duels drop constraint if exists duels_duration_check;
alter table public.duels add constraint duels_duration_check check (duration_hours in (1, 6, 24, 72, 168));

alter table public.duels add constraint duels_title_check
  check (title is null or char_length(title) between 4 and 80);
alter table public.duels add constraint duels_objective_check
  check (objective is null or char_length(objective) between 10 and 280);
-- Mirrors the slug rule in lib/duels/demo.ts and the composer's suggestions.
alter table public.duels add constraint duels_skill_check
  check (skill is null or skill ~ '^[a-z0-9][a-z0-9-]{1,23}$');
alter table public.duels add constraint duels_difficulty_check
  check (difficulty is null or difficulty between 1 and 3);

-- Every open challenge that predates this migration was a lobby post.
update public.duels
   set is_public = true
 where opponent_id is null and state = 'pending' and not is_public;

-- The instant-settlement hook looks up a member's running duels on every
-- verification, so give that lookup a partial index of its own.
create index if not exists duels_active_challenger_idx on public.duels (challenger_id) where state = 'active';
create index if not exists duels_active_opponent_idx   on public.duels (opponent_id)   where state = 'active';

-- Lobby rows are readable by any signed-in member (blocks still hold). The
-- old policy keyed off "opponent_id is null"; the flag says so explicitly.
drop policy if exists duels_read on public.duels;
create policy duels_read on public.duels for select to authenticated using (
  challenger_id = (select auth.uid())
  or opponent_id = (select auth.uid())
  or (is_public and opponent_id is null and state = 'pending'
      and not public.is_blocked_between(challenger_id, (select auth.uid())))
);

-- ── 2. The payload the board reads ──────────────────────────────────────
create or replace function public.duel_json(d public.duels, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', d.id, 'state', d.state, 'category', d.category, 'duration_hours', d.duration_hours,
    'stake', d.stake, 'rake_bps', d.rake_bps, 'message', d.message,
    'is_public', d.is_public, 'title', d.title, 'objective', d.objective,
    'skill', d.skill, 'difficulty', d.difficulty,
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

-- ── 3. Posting to the lobby ─────────────────────────────────────────────

-- A custom, skilled duel: title, objective, skill tag, difficulty, stake and
-- window. The stake is locked now, exactly like create_duel(), and matched by
-- whoever accepts. The window starts at acceptance, so a challenge that sits
-- overnight does not eat its own clock.
create or replace function public.create_lobby_duel(
  p_title text, p_objective text, p_skill text, p_difficulty integer,
  p_category public.task_category, p_duration_hours integer,
  p_stake bigint default 0, p_message text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_title text := btrim(coalesce(p_title, ''));
  v_objective text := btrim(coalesce(p_objective, ''));
  v_skill text := nullif(lower(btrim(coalesce(p_skill, ''))), '');
  v_stake bigint := coalesce(p_stake, 0);
  v_msg text := nullif(btrim(coalesce(p_message, '')), '');
  v_max bigint;
  v_id uuid;
  w public.wallets;
begin
  if char_length(v_title) < 4 or char_length(v_title) > 80 then
    raise exception 'duel_title_invalid' using errcode = '22023';
  end if;
  if char_length(v_objective) < 10 or char_length(v_objective) > 280 then
    raise exception 'duel_objective_invalid' using errcode = '22023';
  end if;
  if v_skill is not null and v_skill !~ '^[a-z0-9][a-z0-9-]{1,23}$' then
    raise exception 'duel_skill_invalid' using errcode = '22023';
  end if;
  if p_difficulty is not null and p_difficulty not between 1 and 3 then
    raise exception 'duel_difficulty_invalid' using errcode = '22023';
  end if;
  if coalesce(p_duration_hours, 0) not in (1, 6, 24, 72, 168) then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;
  if v_stake < 0 then raise exception 'invalid_stake' using errcode = '22023'; end if;
  if v_msg is not null and char_length(v_msg) > 140 then
    raise exception 'duel_message_too_long' using errcode = '22023';
  end if;
  if v_stake > 0 then
    if me.self_excluded_until is not null and me.self_excluded_until > now() then
      raise exception 'self_excluded' using errcode = 'P0001';
    end if;
    v_max := public.duel_max_stake(me.tier);
    if v_stake > v_max then raise exception 'stake_too_high' using errcode = 'P0001', detail = v_max::text; end if;
  end if;
  if (select count(*) from public.duels where challenger_id = me.id and state = 'pending') >= 5 then
    raise exception 'too_many_open_duels' using errcode = 'P0001';
  end if;
  -- Two identical posts from one member is a double submit, not a new duel.
  if exists (select 1 from public.duels
              where challenger_id = me.id and state = 'pending' and is_public
                and lower(title) = lower(v_title)) then
    raise exception 'duel_exists' using errcode = 'P0001';
  end if;

  insert into public.duels (challenger_id, opponent_id, category, duration_hours, stake, rake_bps, message,
                            is_public, title, objective, skill, difficulty)
  values (me.id, null, p_category, p_duration_hours, v_stake,
          least(greatest(round(public.cfg_num('duel_rake', 0.05) * 10000), 0), 2000)::integer, v_msg,
          true, v_title, v_objective, v_skill, p_difficulty::smallint)
  returning id into v_id;
  if v_stake > 0 then
    perform public.lock_funds(me.id, v_stake, 'pool_contribution', 'duel', v_id,
      'duel:' || v_id::text || ':lock:' || me.id::text, jsonb_build_object('duel_id', v_id));
  end if;
  select * into w from public.wallets where user_id = me.id;
  return jsonb_build_object('id', v_id, 'balance', w.balance, 'locked', w.locked);
end;
$$;

-- The lobby: public challenges from other members, newest first, minus
-- anyone the caller has blocked. Your own posts ride in get_duels().mine.
create or replace function public.get_duel_lobby(p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(public.duel_json(d, v_uid) order by d.created_at desc)
      from (select * from public.duels
             where is_public and state = 'pending' and opponent_id is null
               and challenger_id <> v_uid
               and created_at > now() - interval '48 hours'
               and not public.is_blocked_between(challenger_id, v_uid)
             order by created_at desc limit v_limit) d), '[]'::jsonb);
end;
$$;

-- ── 4. Settlement: first to finish ──────────────────────────────────────

-- The one award path for an instant win. Whoever's conditional UPDATE lands
-- first owns the duel; the other finisher's UPDATE blocks on the row lock,
-- then re-reads state as 'settled', matches nothing, and returns null without
-- paying a spark. Money outside the guard is idempotent anyway: the ledger
-- keys below are the same ones duel_settle() uses.
create or replace function public.duel_claim(p_duel uuid, p_winner uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.duels;
  v_loser uuid;
  v_winner_name text;
  v_rake bigint := 0;
  v_prize bigint := 0;
  v_key text;
begin
  select * into d from public.duels where id = p_duel;
  if not found or d.state <> 'active' or d.opponent_id is null then return null; end if;
  if p_winner is distinct from d.challenger_id and p_winner is distinct from d.opponent_id then return null; end if;

  v_loser := case when p_winner = d.challenger_id then d.opponent_id else d.challenger_id end;
  if d.stake > 0 then
    v_rake := floor(2 * d.stake * d.rake_bps / 10000.0)::bigint;
    v_prize := 2 * d.stake - v_rake;
  end if;

  -- Both wallets are locked in a canonical order before any money moves: two
  -- duels between the same pair can finish at once, and this is what keeps
  -- them from deadlocking each other.
  perform 1 from public.wallets where user_id = least(d.challenger_id, d.opponent_id) for update;
  perform 1 from public.wallets where user_id = greatest(d.challenger_id, d.opponent_id) for update;

  update public.duels
     set state = 'settled',
         settled_at = now(),
         winner_id = p_winner,
         challenger_score = public.duel_score(d.challenger_id, d.category, d.starts_at, least(now(), d.ends_at)),
         opponent_score   = public.duel_score(d.opponent_id,   d.category, d.starts_at, least(now(), d.ends_at)),
         payout = v_prize
   where id = p_duel and state = 'active'
  returning * into d;
  if not found then return null; end if;

  v_key := 'duel:' || d.id::text || ':settle:';
  if d.stake > 0 then
    perform public.release_funds(p_winner, d.stake, d.stake, 'pool_payout', 'duel', d.id, v_key || p_winner::text,
      jsonb_build_object('duel_id', d.id, 'outcome', 'won', 'how', 'first_finish'));
    if v_prize - d.stake > 0 then
      perform public.credit_user(p_winner, v_prize - d.stake, 'pool_payout', 'duel', d.id, v_key || p_winner::text || ':win',
        jsonb_build_object('duel_id', d.id, 'outcome', 'won', 'rake', v_rake, 'how', 'first_finish'));
    end if;
    perform public.release_funds(v_loser, d.stake, 0, 'pool_contribution', 'duel', d.id, v_key || v_loser::text,
      jsonb_build_object('duel_id', d.id, 'outcome', 'lost', 'how', 'first_finish'));
  end if;

  select coalesce(nullif(trim(display_name), ''), username::text) into v_winner_name
    from public.profiles where id = p_winner;
  insert into public.notifications (user_id, kind, title, body, data)
  values (p_winner, 'social', 'You won your duel',
          case when d.stake > 0 then format('First to finish — +%s Spark.', v_prize - d.stake)
               else 'First to finish, and the duel is yours.' end,
          jsonb_build_object('href', '/duels', 'duel_id', d.id)),
         (v_loser, 'social', 'Your duel is over',
          case when d.stake > 0 then format('%s finished first. Your %s Spark stake is spent.', v_winner_name, d.stake)
               else format('%s finished first.', v_winner_name) end,
          jsonb_build_object('href', '/duels', 'duel_id', d.id));
  return public.duel_json(d, p_winner);
end;
$$;

-- The verification hook: one verified task settles every running duel the
-- finisher is in whose category the task matches. A category-less duel
-- (the skilled, "any verified task" kind) accepts any category.
create or replace function public.duel_on_verified(p_user uuid, p_task uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_cat public.task_category;
  v_at timestamptz;
  r record;
  n integer := 0;
begin
  if p_user is null or p_task is null then return 0; end if;
  select t.category, coalesce(u.submitted_at, u.resolved_at, now())
    into v_cat, v_at
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.id = p_task and u.user_id = p_user and u.state = 'verified';
  if not found then return 0; end if;

  for r in select id from public.duels
            where state = 'active'
              and starts_at <= v_at and ends_at > v_at
              and (category is null or category = v_cat)
              and (challenger_id = p_user or opponent_id = p_user)
            order by created_at
  loop
    if public.duel_claim(r.id, p_user) is not null then n := n + 1; end if;
  end loop;
  return n;
end;
$$;

-- Triggers never let a duel break the verification that caused it: the
-- payout is retried on the next verified task, and duel_settle_due() has the
-- row's back once the deadline passes.
create or replace function public.duel_task_progress()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform public.duel_on_verified(new.user_id, new.id);
  exception when others then
    raise warning 'duel settlement skipped for task %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
drop trigger if exists duel_task_progress on public.user_tasks;
create trigger duel_task_progress after update of state on public.user_tasks
  for each row when (new.state = 'verified' and old.state is distinct from 'verified')
  execute function public.duel_task_progress();

-- Past due and nobody finished inside the window: hand it to duel_settle(),
-- which pays the higher verified score or refunds a dead heat. Bounded, and
-- called both by the job and lazily from get_duels().
create or replace function public.duel_settle_due(p_user uuid default null, p_limit integer default 50)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n integer := 0;
begin
  for r in select id from public.duels
            where state = 'active' and ends_at <= now()
              and (p_user is null or challenger_id = p_user or opponent_id = p_user)
            order by ends_at limit least(greatest(coalesce(p_limit, 50), 1), 500)
  loop
    begin
      perform public.duel_settle(r.id);
      n := n + 1;
    exception when others then
      raise warning 'duel % not settled: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end;
$$;

-- ── 5. Accepting, and the existing create path ──────────────────────────

-- create_duel() keeps its shape; an opponent-less challenge is by definition
-- a public lobby post now.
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
  if coalesce(p_duration_hours, 0) not in (1, 6, 24, 72, 168) then raise exception 'invalid_duration' using errcode = '22023'; end if;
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

  insert into public.duels (challenger_id, opponent_id, category, duration_hours, stake, rake_bps, message, is_public)
  values (me.id, p_opponent, p_category, p_duration_hours, v_stake,
          least(greatest(round(public.cfg_num('duel_rake', 0.05) * 10000), 0), 2000)::integer, v_msg,
          p_opponent is null)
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
            jsonb_build_object('href', '/duels', 'duel_id', v_id));
  end if;
  select * into w from public.wallets where user_id = me.id;
  return jsonb_build_object('id', v_id, 'balance', w.balance, 'locked', w.locked);
end;
$$;

-- Accepting is a claim in its own right: the conditional UPDATE decides which
-- of two simultaneous takers gets the duel, and the loser's lock rolls back.
create or replace function public.accept_duel(p_duel uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  d public.duels;
  v_max bigint;
  v_ends timestamptz;
  w public.wallets;
begin
  select * into d from public.duels where id = p_duel;
  if not found or d.state <> 'pending'
     or (d.opponent_id is not null and d.opponent_id <> me.id)
     or (d.opponent_id is null and not d.is_public)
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

  v_ends := now() + make_interval(hours => d.duration_hours);
  if d.opponent_id = me.id then
    update public.duels
       set opponent_id = me.id, state = 'active', responded_at = now(), starts_at = now(), ends_at = v_ends
     where id = d.id and state = 'pending' and opponent_id = me.id
    returning * into d;
  else
    update public.duels
       set opponent_id = me.id, state = 'active', responded_at = now(), starts_at = now(), ends_at = v_ends
     where id = d.id and state = 'pending' and opponent_id is null
    returning * into d;
  end if;
  if not found then raise exception 'duel_not_found' using errcode = 'P0002'; end if;

  insert into public.notifications (user_id, kind, title, body, data)
  values (d.challenger_id, 'social', coalesce(nullif(trim(me.display_name), ''), me.username::text) || ' accepted your duel',
          format('First verified task wins — %s hours on the clock. Good luck.', d.duration_hours),
          jsonb_build_object('href', '/duels', 'duel_id', d.id));
  select * into w from public.wallets where user_id = me.id;
  return jsonb_build_object('id', d.id, 'balance', w.balance, 'locked', w.locked, 'ends_at', v_ends);
end;
$$;

-- ── 6. The board, and the job ───────────────────────────────────────────

-- Reads settle as they go: a duel whose window closed while the app was idle
-- is paid the first time either participant loads the page, not whenever the
-- next cron tick lands. Volatile now, because it writes.
create or replace function public.get_duels()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('mine', '[]'::jsonb, 'open', '[]'::jsonb, 'max_stake', 0);
  end if;
  perform public.duel_settle_due(v_uid, 50);
  return (
    select jsonb_build_object(
      'mine', coalesce((select jsonb_agg(public.duel_json(d, v_uid) order by (d.state in ('pending', 'active')) desc, d.created_at desc)
                          from (select * from public.duels
                                 where (challenger_id = v_uid or opponent_id = v_uid)
                                   and (state in ('pending', 'active') or created_at > now() - interval '30 days')
                                 order by created_at desc limit 30) d), '[]'::jsonb),
      'open', coalesce((select jsonb_agg(public.duel_json(d, v_uid) order by d.created_at desc)
                          from (select * from public.duels
                                 where is_public and state = 'pending' and opponent_id is null and challenger_id <> v_uid
                                   and created_at > now() - interval '48 hours'
                                   and not public.is_blocked_between(challenger_id, v_uid)
                                 order by created_at desc limit 20) d), '[]'::jsonb),
      'max_stake', public.duel_max_stake((select tier from public.profiles where id = v_uid))));
end;
$$;

-- Scheduled: settle finished duels, expire challenges nobody took in 48h.
create or replace function public.job_settle_duels()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n integer := 0;
begin
  n := n + public.duel_settle_due(null, 500);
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

-- ── 7. Grants ───────────────────────────────────────────────────────────
-- Keep the internal helpers private; the two new client entry points join
-- the existing duel surface on `authenticated`.
revoke all on function
  public.duel_claim(uuid, uuid), public.duel_settle_due(uuid, integer),
  public.duel_on_verified(uuid, uuid), public.duel_task_progress()
  from public, anon, authenticated;

revoke all on function
  public.create_lobby_duel(text, text, text, integer, public.task_category, integer, bigint, text),
  public.get_duel_lobby(integer)
  from public, anon;

grant execute on function
  public.create_lobby_duel(text, text, text, integer, public.task_category, integer, bigint, text),
  public.get_duel_lobby(integer)
  to authenticated;
