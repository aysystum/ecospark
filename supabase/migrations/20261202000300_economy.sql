-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0300 · economy engine
-- Spec §5.2, §7. Nothing but these functions writes to `wallets`; clients
-- have no INSERT/UPDATE/DELETE on wallets or ledger_entries (0900).
-- All functions: SECURITY DEFINER, search_path = '', fully qualified names.
-- ════════════════════════════════════════════════════════════════════════

-- ── Classification ──────────────────────────────────────────────────────

-- Faucets mint Spark from verified real action (§7.1) and grow lifetime
-- points. Arena winnings, refunds and marketplace proceeds are transfers,
-- not faucets, so they never move tier.
create or replace function public.is_faucet_reason(r public.ledger_reason)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select r in (
    'task_verified', 'task_bonus', 'daily_bonus', 'streak_bonus', 'streak_milestone',
    'referral_bonus', 'referral_milestone', 'learn_completed', 'quiz_perfect',
    'achievement', 'season_pass', 'leaderboard_prize', 'guild_payout', 'event_reward', 'welcome_grant'
  );
$$;

-- The daily soft taper (§7.4) applies to repeatable activity, not to prizes,
-- milestones, referrals or grants.
create or replace function public.is_tapered_reason(r public.ledger_reason)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select r in ('task_verified', 'task_bonus', 'learn_completed', 'quiz_perfect');
$$;

-- Appendix A — mirrored exactly by lib/economy/tiers.ts.
create or replace function public.tier_for_points(p bigint)
returns smallint language sql immutable parallel safe set search_path = '' as $$
  select case
    when p < 1000   then 0
    when p < 5000   then 1
    when p < 15000  then 2
    when p < 50000  then 3
    when p < 150000 then 4
    else 5
  end::smallint;
$$;

-- ── Config access (§7.4: every constant lives in app_config) ────────────

create or replace function public.cfg_num(p_key text, p_default numeric)
returns numeric language sql stable set search_path = '' as $$
  select coalesce((select (value #>> '{}')::numeric from public.app_config where key = p_key), p_default);
$$;

create or replace function public.cfg_json(p_key text, p_default jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce((select value from public.app_config where key = p_key), p_default);
$$;

-- ── Time helpers: "today" is the user's local day (§11.2) ───────────────

create or replace function public.user_timezone(p_user uuid)
returns text language sql stable set search_path = '' as $$
  select coalesce((select timezone from public.profiles where id = p_user), 'UTC');
$$;

create or replace function public.local_today(p_user uuid)
returns date language sql stable set search_path = '' as $$
  select (now() at time zone public.user_timezone(p_user))::date;
$$;

-- UTC instant of the user's local midnight starting p_day.
create or replace function public.local_midnight(p_user uuid, p_day date)
returns timestamptz language sql stable set search_path = '' as $$
  select (p_day::timestamp) at time zone public.user_timezone(p_user);
$$;

-- ── The daily taper (§7.4), marginal like tax brackets ──────────────────
-- Bands are measured in Spark *paid* today. Mirrors applyDailyTaper() in
-- lib/economy/earning.ts; both are unit-tested against the same cases.

create or replace function public.apply_daily_taper(p_earned_today bigint, p_raw bigint)
returns bigint language plpgsql stable set search_path = '' as $$
declare
  t1 numeric := public.cfg_num('taper_threshold_1', 1200);
  r1 numeric := public.cfg_num('taper_rate_1', 0.5);
  t2 numeric := public.cfg_num('taper_threshold_2', 2000);
  r2 numeric := public.cfg_num('taper_rate_2', 0.25);
  paid_so_far numeric := greatest(p_earned_today, 0);
  raw numeric := greatest(p_raw, 0);
  paid numeric := 0;
  use_raw numeric;
begin
  if raw = 0 then return 0; end if;
  -- Band 0: full rate up to t1.
  if paid_so_far < t1 then
    use_raw := least(raw, t1 - paid_so_far);
    paid := paid + use_raw; paid_so_far := paid_so_far + use_raw; raw := raw - use_raw;
  end if;
  -- Band 1: r1 between t1 and t2.
  if raw > 0 and paid_so_far < t2 then
    use_raw := least(raw, (t2 - greatest(paid_so_far, t1)) / r1);
    paid := paid + use_raw * r1; paid_so_far := paid_so_far + use_raw * r1; raw := raw - use_raw;
  end if;
  -- Band 2: r2 beyond t2.
  if raw > 0 then paid := paid + raw * r2; end if;
  return floor(paid + 0.000000001)::bigint;
end;
$$;

-- ── The single writer ───────────────────────────────────────────────────
-- Row-locks the wallet, enforces non-negative balance and locked, writes the
-- ledger row and the wallet in one transaction. A repeated idempotency key
-- returns the original entry instead of moving Spark twice.

create or replace function public.post_ledger(
  p_user uuid,
  p_amount bigint,
  p_locked_delta bigint,
  p_reason public.ledger_reason,
  p_ref_type text,
  p_ref_id uuid,
  p_idempotency_key text,
  p_metadata jsonb default '{}'
) returns public.ledger_entries
language plpgsql security definer set search_path = '' as $$
declare
  w public.wallets;
  e public.ledger_entries;
  new_balance bigint;
  new_locked bigint;
begin
  if p_idempotency_key is not null then
    select * into e from public.ledger_entries where idempotency_key = p_idempotency_key;
    if found then return e; end if;
  end if;

  select * into w from public.wallets where user_id = p_user for update;
  if not found then
    raise exception 'wallet_not_found' using errcode = 'P0002';
  end if;

  new_locked  := w.locked + p_locked_delta;
  new_balance := w.balance + p_amount - p_locked_delta;
  if new_balance < 0 then
    raise exception 'insufficient_funds' using errcode = 'P0001', detail = format('balance %s, change %s', w.balance, p_amount - p_locked_delta);
  end if;
  if new_locked < 0 then
    raise exception 'insufficient_locked' using errcode = 'P0001';
  end if;

  insert into public.ledger_entries (user_id, amount, locked_delta, balance_after, locked_after, reason, ref_type, ref_id, idempotency_key, metadata)
  values (p_user, p_amount, p_locked_delta, new_balance, new_locked, p_reason, p_ref_type, p_ref_id, p_idempotency_key, coalesce(p_metadata, '{}'))
  returning * into e;

  update public.wallets
     set balance = new_balance, locked = new_locked, version = version + 1, updated_at = now()
   where user_id = p_user;

  return e;
end;
$$;

-- §5.2 signature. Applies the taper to tapered faucets, bumps lifetime
-- points and recomputes tier for faucets, then posts.
create or replace function public.credit_user(
  p_user uuid,
  p_amount bigint,
  p_reason public.ledger_reason,
  p_ref_type text,
  p_ref_id uuid,
  p_idempotency_key text,
  p_metadata jsonb default '{}'
) returns public.ledger_entries
language plpgsql security definer set search_path = '' as $$
declare
  e public.ledger_entries;
  paid bigint := p_amount;
  earned_today bigint;
  meta jsonb := coalesce(p_metadata, '{}');
begin
  if p_amount = 0 then
    raise exception 'zero_amount' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    select * into e from public.ledger_entries where idempotency_key = p_idempotency_key;
    if found then return e; end if;
  end if;

  if p_amount > 0 and public.is_tapered_reason(p_reason) then
    select coalesce(sum(amount), 0) into earned_today
      from public.ledger_entries
     where user_id = p_user
       and amount > 0
       and public.is_tapered_reason(reason)
       and created_at >= public.local_midnight(p_user, public.local_today(p_user));
    paid := public.apply_daily_taper(earned_today, p_amount);
    if paid <> p_amount then
      meta := meta || jsonb_build_object('raw_amount', p_amount, 'tapered', true, 'earned_today_before', earned_today);
    end if;
    if paid = 0 then paid := 1; end if; -- a verified action always pays something
  end if;

  e := public.post_ledger(p_user, paid, 0, p_reason, p_ref_type, p_ref_id, p_idempotency_key, meta);

  if paid > 0 and public.is_faucet_reason(p_reason) then
    update public.profiles
       set lifetime_points = lifetime_points + paid,
           tier = public.tier_for_points(lifetime_points + paid - prestige_baseline)
     where id = p_user;
  end if;

  return e;
end;
$$;

-- Long-lived stakes (prediction markets, perp margin): spendable → locked.
create or replace function public.lock_funds(
  p_user uuid, p_amount bigint, p_reason public.ledger_reason,
  p_ref_type text, p_ref_id uuid, p_idempotency_key text, p_metadata jsonb default '{}'
) returns public.ledger_entries
language plpgsql security definer set search_path = '' as $$
begin
  if p_amount <= 0 then raise exception 'non_positive_amount' using errcode = '22023'; end if;
  return public.post_ledger(p_user, 0, p_amount, p_reason, p_ref_type, p_ref_id, p_idempotency_key, p_metadata);
end;
$$;

-- Release locked Spark: p_returned goes back to spendable, the remainder of
-- p_locked is destroyed (a lost stake, a liquidated margin).
create or replace function public.release_funds(
  p_user uuid, p_locked bigint, p_returned bigint, p_reason public.ledger_reason,
  p_ref_type text, p_ref_id uuid, p_idempotency_key text, p_metadata jsonb default '{}'
) returns public.ledger_entries
language plpgsql security definer set search_path = '' as $$
begin
  if p_locked <= 0 or p_returned < 0 or p_returned > p_locked then
    raise exception 'invalid_release' using errcode = '22023';
  end if;
  -- Total holdings fall by the destroyed part; locked falls by the full stake.
  return public.post_ledger(p_user, p_returned - p_locked, -p_locked, p_reason, p_ref_type, p_ref_id, p_idempotency_key, p_metadata);
end;
$$;

-- ── Integrity (§5.2: "this single check will catch almost every bug") ───

create or replace function public.reconcile_ledger()
returns table (user_id uuid, ledger_total bigint, wallet_total bigint, ledger_locked bigint, wallet_locked bigint)
language sql stable security definer set search_path = '' as $$
  select w.user_id,
         coalesce(l.total, 0)::bigint,
         (w.balance + w.locked)::bigint,
         coalesce(l.locked, 0)::bigint,
         w.locked
    from public.wallets w
    left join (
      select le.user_id, sum(le.amount) as total, sum(le.locked_delta) as locked
        from public.ledger_entries le group by le.user_id
    ) l on l.user_id = w.user_id
   where coalesce(l.total, 0) <> w.balance + w.locked
      or coalesce(l.locked, 0) <> w.locked;
$$;

create or replace function public.run_reconciliation()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n_accounts integer;
  bad jsonb;
  n_bad integer;
begin
  select count(*) into n_accounts from public.wallets;
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'), count(*) into bad, n_bad from public.reconcile_ledger() r;
  insert into public.ledger_reconciliation_runs (accounts, mismatches, details) values (n_accounts, n_bad, bad);
  if n_bad > 0 then
    raise warning 'ledger reconciliation found % mismatched accounts', n_bad;
  end if;
  return n_bad;
end;
$$;

-- ── Append-only guards ──────────────────────────────────────────────────

create or replace function public.forbid_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end;
$$;

create trigger ledger_entries_append_only
  before update or delete on public.ledger_entries
  for each row execute function public.forbid_mutation();

create trigger admin_audit_log_append_only
  before update or delete on public.admin_audit_log
  for each row execute function public.forbid_mutation();

-- ── Config versioning ───────────────────────────────────────────────────

create or replace function public.app_config_versioning()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.app_config_history (key, old_value, new_value, changed_by)
  values (coalesce(new.key, old.key),
          case when tg_op = 'INSERT' then null else old.value end,
          case when tg_op = 'DELETE' then null else new.value end,
          coalesce(new.updated_by, old.updated_by));
  return coalesce(new, old);
end;
$$;

create trigger app_config_history_trg
  after insert or update or delete on public.app_config
  for each row execute function public.app_config_versioning();
