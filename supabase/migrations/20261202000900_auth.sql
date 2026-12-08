-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0900 · signup, verification, onboarding, referrals, roles
-- Spec §6.2, §10.
-- ════════════════════════════════════════════════════════════════════════

-- ── Admin identity (§6.2) ───────────────────────────────────────────────
-- The role is stored in auth.users.raw_app_meta_data.app_role, which users
-- cannot modify. Supabase JWTs already carry app_metadata, so RLS can read
-- it with no auth hook. (The spec's literal `role` claim is unusable:
-- Supabase reserves `role` for the Postgres role, e.g. 'authenticated'.)

create or replace function public.app_role()
returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(auth.jwt() ->> 'app_role', ''), auth.jwt() -> 'app_metadata' ->> 'app_role');
$$;

create or replace function public.is_admin(p_min text default 'support')
returns boolean language sql stable set search_path = '' as $$
  select coalesce(
    (case public.app_role() when 'owner' then 3 when 'moderator' then 2 when 'support' then 1 else 0 end)
    >= (case p_min when 'owner' then 3 when 'moderator' then 2 else 1 end),
    false);
$$;

-- Optional: lifts app_role to a top-level claim. Enable under
-- Authentication → Hooks → Custom Access Token if you want it; RLS works
-- either way because app_role() falls back to app_metadata.
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  claims jsonb := event -> 'claims';
  v_role text := claims -> 'app_metadata' ->> 'app_role';
begin
  if v_role in ('support', 'moderator', 'owner') then
    claims := jsonb_set(claims, '{app_role}', to_jsonb(v_role));
  end if;
  return jsonb_set(event, '{claims}', claims);
end;
$$;

-- ── Referral codes ──────────────────────────────────────────────────────
-- 8 chars of Crockford base32 without I, L, O, U, so codes survive being
-- read aloud. 32^8 ≈ 1.1e12; collisions retry.

create or replace function public.generate_referral_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  bytes bytea;
  code text;
  i integer;
begin
  loop
    bytes := extensions.gen_random_bytes(8);
    code := '';
    for i in 0 .. 7 loop
      code := code || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where referral_code = code);
  end loop;
  return code;
end;
$$;

-- ── Signup trigger (§10.3) ──────────────────────────────────────────────
-- Claims the username at signup (not verification), creates the wallet at
-- zero, records — but does not pay — the referral, and commits the first
-- provably-fair seed pair. The UNIQUE constraint is the real authority on
-- usernames (§10.2); a lost race surfaces as a clean 'username_taken'.

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}');
  v_username text := lower(trim(meta ->> 'username'));
  v_code text := upper(trim(meta ->> 'referral_code'));
  v_referrer uuid;
  v_tz text := coalesce(nullif(meta ->> 'timezone', ''), 'UTC');
  v_seed text;
  v_seed_id uuid;
begin
  if v_username is null or v_username = '' then
    -- OAuth signups pick a username after the provider returns (§10.6).
    v_username := 'grower_' || lower(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 10));
  elsif v_username !~ '^[a-z][a-z0-9_]{2,19}$' then
    raise exception 'username_invalid' using errcode = '22023';
  elsif exists (select 1 from public.usernames_reserved where lower(username::text) = v_username) then
    raise exception 'username_reserved' using errcode = '22023';
  end if;

  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then
    v_tz := 'UTC';
  end if;

  begin
    insert into public.profiles (id, username, display_name, timezone, referral_code, verified_at, age_confirmed_at, terms_accepted_at)
    values (
      new.id, v_username, nullif(trim(meta ->> 'display_name'), ''), v_tz,
      public.generate_referral_code(),
      new.email_confirmed_at,
      case when (meta ->> 'age_confirmed')::boolean then coalesce((meta ->> 'age_confirmed_at')::timestamptz, now()) end,
      case when (meta ->> 'terms_accepted')::boolean then coalesce((meta ->> 'terms_accepted_at')::timestamptz, now()) end
    );
  exception when unique_violation then
    raise exception 'username_taken' using errcode = '23505';
  end;

  insert into public.wallets (user_id) values (new.id);

  if v_code ~ '^[0-9A-HJKMNP-TV-Z]{8}$' then
    select id into v_referrer from public.profiles where referral_code = v_code and id <> new.id;
    if v_referrer is not null then
      update public.profiles set referred_by = v_referrer where id = new.id;
      insert into public.pending_referrals (referee_id, referrer_id) values (new.id, v_referrer);
    end if;
  end if;

  v_seed := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.fairness_seeds (user_id, server_seed_hash, client_seed)
  values (new.id, encode(extensions.digest(v_seed, 'sha256'), 'hex'), encode(extensions.gen_random_bytes(8), 'hex'))
  returning id into v_seed_id;
  insert into public.fairness_seed_secrets (seed_id, server_seed) values (v_seed_id, v_seed);

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Verification is recorded by the database the moment GoTrue confirms the
-- email — no service-role call from the app is required.
create or replace function public.handle_user_verified()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null and old.email_confirmed_at is null then
    update public.profiles set verified_at = coalesce(verified_at, new.email_confirmed_at) where id = new.id;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_verified
  after update of email_confirmed_at on auth.users
  for each row execute function public.handle_user_verified();

-- Kept for explicit server use (e.g. an admin re-verifying an account).
create or replace function public.mark_verified(p_user uuid)
returns void language sql security definer set search_path = '' as $$
  update public.profiles set verified_at = coalesce(verified_at, now()) where id = p_user;
$$;

-- ── Public lookups for the signup form (§10.1) ──────────────────────────

create or replace function public.check_username_available(p_username text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v text := lower(trim(p_username));
begin
  if v is null or v !~ '^[a-z][a-z0-9_]{2,19}$' then
    return jsonb_build_object('available', false, 'reason', 'invalid_format');
  end if;
  if exists (select 1 from public.usernames_reserved where lower(username::text) = v) then
    return jsonb_build_object('available', false, 'reason', 'reserved');
  end if;
  if exists (select 1 from public.profiles where lower(username::text) = v) then
    return jsonb_build_object('available', false, 'reason', 'taken');
  end if;
  return jsonb_build_object('available', true, 'reason', null);
end;
$$;

create or replace function public.resolve_referral_code(p_code text)
returns table (username text, display_name text, avatar_url text)
language sql stable security definer set search_path = '' as $$
  select p.username::text, p.display_name, p.avatar_url
    from public.profiles p
   where p.referral_code = upper(trim(p_code)) and p.deleted_at is null and p.banned_until is null
   limit 1;
$$;

-- ── Onboarding (§10.5) ──────────────────────────────────────────────────

create or replace function public.complete_onboarding(p_interests text[], p_daily_goal smallint, p_companion text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_interests public.task_category[];
  e public.ledger_entries;
  v_grant bigint := public.cfg_num('welcome_grant', 200)::bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_daily_goal not in (1, 3, 6) then raise exception 'invalid_goal' using errcode = '22023'; end if;
  if p_companion not in ('fern', 'rill', 'volt', 'lumen') then raise exception 'invalid_companion' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct x::public.task_category), '{}') into v_interests from unnest(p_interests) x;
  if cardinality(v_interests) = 0 then raise exception 'pick_an_interest' using errcode = '22023'; end if;

  update public.profiles
     set interests = v_interests,
         daily_goal = p_daily_goal,
         equipped = equipped || jsonb_build_object('companion', p_companion),
         onboarded_at = coalesce(onboarded_at, now())
   where id = v_uid;

  e := public.credit_user(v_uid, v_grant, 'welcome_grant', 'onboarding', null, 'welcome:' || v_uid::text, '{}');
  perform public.assign_tasks(v_uid, public.local_today(v_uid))
    where not exists (select 1 from public.user_tasks where user_id = v_uid and assigned_on = public.local_today(v_uid));

  return jsonb_build_object('balance', e.balance_after, 'granted', v_grant);
end;
$$;

-- ── Referral payout (§10.5, §25) ────────────────────────────────────────
-- Paid once, on the referee's first verified task: 250 to the referrer,
-- 100 to the referee, plus referrer milestones at 5 / 25 / 100.

create or replace function public.pay_pending_referral(p_referee uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.pending_referrals;
  v_paid_count integer;
  v_milestone integer;
begin
  select * into r from public.pending_referrals where referee_id = p_referee and paid_at is null for update;
  if not found then return; end if;

  perform public.credit_user(r.referrer_id, public.cfg_num('referral_referrer', 250)::bigint, 'referral_bonus', 'referral', null,
                             'referral:referrer:' || p_referee::text, jsonb_build_object('referee', p_referee));
  perform public.credit_user(p_referee, public.cfg_num('referral_referee', 100)::bigint, 'referral_bonus', 'referral', null,
                             'referral:referee:' || p_referee::text, jsonb_build_object('referrer', r.referrer_id));
  update public.pending_referrals set paid_at = now() where referee_id = p_referee;

  select count(*) into v_paid_count from public.pending_referrals where referrer_id = r.referrer_id and paid_at is not null;
  foreach v_milestone in array array[5, 25, 100] loop
    if v_paid_count = v_milestone then
      perform public.credit_user(r.referrer_id, public.cfg_num('referral_milestone', 1000)::bigint, 'referral_milestone', 'referral', null,
                                 format('referral:milestone:%s:%s', r.referrer_id, v_milestone), jsonb_build_object('count', v_milestone));
    end if;
  end loop;

  insert into public.notifications (user_id, kind, title, body)
  values (r.referrer_id, 'reward', 'Referral bonus', 'Someone you invited verified their first task. +250 Spark.'),
         (p_referee, 'reward', 'Welcome bonus', 'Your first verified task unlocked your referral bonus. +100 Spark.');
end;
$$;

-- ── Profile actions with rules attached ─────────────────────────────────

-- Username change: a 2,500 Spark sink, once per 30 days (§7.2).
create or replace function public.change_username(p_username text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v text := lower(trim(p_username));
  v_check jsonb;
  p public.profiles;
  e public.ledger_entries;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  v_check := public.check_username_available(v);
  if not (v_check ->> 'available')::boolean then
    raise exception 'username_%', v_check ->> 'reason' using errcode = '22023';
  end if;
  select * into p from public.profiles where id = v_uid for update;
  if p.username_changed_at > now() - interval '30 days' then
    raise exception 'username_change_cooldown' using errcode = 'P0001';
  end if;
  e := public.credit_user(v_uid, -public.cfg_num('username_change_cost', 2500)::bigint, 'username_change', 'profile', v_uid, null,
                          jsonb_build_object('from', p.username::text, 'to', v));
  begin
    update public.profiles set username = v, username_changed_at = now() where id = v_uid;
  exception when unique_violation then
    raise exception 'username_taken' using errcode = '23505';
  end;
  return jsonb_build_object('username', v, 'balance', e.balance_after);
end;
$$;

-- Equip only what you own (§14). Companions are free starters.
create or replace function public.equip_item(p_slot text, p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_equipped jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_slot not in ('frame', 'banner', 'theme', 'title', 'nameplate', 'companion_skin', 'globe_skin', 'card_back') then
    raise exception 'invalid_slot' using errcode = '22023';
  end if;
  if p_item is not null and not exists (
    select 1 from public.user_inventory i join public.reward_items r on r.id = i.item_id
     where i.user_id = v_uid and i.item_id = p_item and i.quantity > 0 and r.type::text = p_slot
  ) then
    raise exception 'not_owned' using errcode = '42501';
  end if;
  update public.profiles
     set equipped = case when p_item is null then equipped - p_slot else equipped || jsonb_build_object(p_slot, p_item) end
   where id = v_uid
   returning equipped into v_equipped;
  return v_equipped;
end;
$$;

-- ── Admin actions (§22) — every one audited ─────────────────────────────

create or replace function public.admin_review_task(p_task uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_approve then
    update public.user_tasks set reviewer_id = auth.uid(), review_note = p_note where id = p_task;
    v_result := public.verify_user_task(p_task, jsonb_build_object('method', 'human_review', 'reviewer', auth.uid()));
  else
    update public.user_tasks
       set state = 'rejected', reviewer_id = auth.uid(), review_note = p_note, resolved_at = now()
     where id = p_task and state = 'submitted';
    if not found then raise exception 'task_not_in_review' using errcode = 'P0001'; end if;
    insert into public.notifications (user_id, kind, title, body)
    select user_id, 'task', 'Proof not accepted', coalesce(p_note, 'The photo did not show the task. You can resubmit once for free.')
      from public.user_tasks where id = p_task;
    v_result := jsonb_build_object('outcome', 'rejected');
  end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
  values (auth.uid(), case when p_approve then 'task.approve' else 'task.reject' end, 'user_task', p_task::text, jsonb_build_object('note', p_note));
  return v_result;
end;
$$;

-- Grant or revoke Spark: owner only, reason mandatory, always on the ledger.
create or replace function public.admin_adjust_spark(p_user uuid, p_amount bigint, p_reason_note text, p_confirm text)
returns public.ledger_entries language plpgsql security definer set search_path = '' as $$
declare
  e public.ledger_entries;
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_reason_note is null or char_length(trim(p_reason_note)) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  if p_confirm is distinct from format('%s %s', case when p_amount > 0 then 'GRANT' else 'REVOKE' end, abs(p_amount)) then
    raise exception 'confirmation_mismatch' using errcode = '22023';
  end if;
  e := public.credit_user(p_user, p_amount, case when p_amount > 0 then 'admin_grant' else 'admin_revoke' end::public.ledger_reason,
                          'admin', null, null, jsonb_build_object('note', p_reason_note, 'admin', auth.uid()));
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
  values (auth.uid(), 'spark.adjust', 'profile', p_user::text, jsonb_build_object('amount', p_amount, 'note', p_reason_note, 'entry', e.id));
  return e;
end;
$$;
