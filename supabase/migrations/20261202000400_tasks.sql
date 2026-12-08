-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0400 · tasks: templates, assignment, proof, verification
-- Spec §5.3, §11, §13.2. Clients never UPDATE user_tasks directly; every
-- transition goes through a SECURITY DEFINER function that checks auth.uid().
-- ════════════════════════════════════════════════════════════════════════

create table public.task_templates (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique check (slug ~ '^[a-z0-9-]{3,80}$'),
  title           text not null check (char_length(title) between 4 and 120),
  description     text not null check (char_length(description) <= 600),
  category        public.task_category not null,
  difficulty      smallint not null check (difficulty between 1 and 5),
  base_points     integer not null check (base_points > 0),
  co2_grams       integer not null default 0 check (co2_grams >= 0),
  impact_source   text,                         -- citation for the CO₂e coefficient (§23.9)
  proof_type      public.proof_type not null,
  proof_hint      text,
  proof_config    jsonb not null default '{}',  -- {"min_seconds":1200} · {"questions":[…]} (answers live in task_quiz_keys)
  cooldown_hours  integer not null default 24 check (cooldown_hours >= 0),
  repeatable      boolean not null default true,
  seasonal        jsonb,
  origin          text not null default 'curated' check (origin in ('curated', 'ai', 'community')),
  generated_by    uuid references public.profiles (id) on delete set null,
  status          text not null default 'active' check (status in ('active', 'draft', 'retired', 'flagged_duplicate')),
  duplicate_of    uuid references public.task_templates (id) on delete set null,
  times_assigned  integer not null default 0,
  times_completed integer not null default 0,
  created_at      timestamptz not null default now()
);
create index task_templates_status_cat_idx on public.task_templates (status, category);

-- Quiz answer keys are server-only: task_templates is publicly readable.
create table public.task_quiz_keys (
  template_id uuid primary key references public.task_templates (id) on delete cascade,
  answers     smallint[] not null,
  pass_count  smallint not null check (pass_count > 0)
);

create table public.user_tasks (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  template_id      uuid not null references public.task_templates (id),
  state            public.task_state not null default 'active',
  points_awarded   integer,
  multiplier       numeric(4,2) not null default 1.0 check (multiplier between 0.1 and 5),
  is_daily_bonus   boolean not null default false,
  self_assigned    boolean not null default false,
  -- The spec's UNIQUE (user_id, template_id, assigned_at::date) is not legal
  -- table-constraint syntax and timestamptz::date is not immutable, so the
  -- user's local assignment day is stored explicitly.
  assigned_on      date not null,
  attempts         smallint not null default 0,
  proof_url        text,
  proof_data       jsonb,
  ai_verdict       jsonb,
  timer_started_at timestamptz,
  reviewer_id      uuid references public.profiles (id) on delete set null,
  review_note      text,
  assigned_at      timestamptz not null default now(),
  expires_at       timestamptz not null,
  submitted_at     timestamptz,
  resolved_at      timestamptz,
  unique (user_id, template_id, assigned_on)
);
create index user_tasks_user_state_idx on public.user_tasks (user_id, state);
create index user_tasks_user_day_idx   on public.user_tasks (user_id, assigned_on desc);
create index user_tasks_review_idx     on public.user_tasks (submitted_at) where state = 'submitted';

-- ── Streaks (§13.2) ─────────────────────────────────────────────────────
-- Lazy: evaluated whenever the user's day is touched. Missed days consume
-- held freezes one-for-one; without enough freezes the streak resets.

create or replace function public.refresh_streak(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.profiles;
  yesterday date := public.local_today(p_user) - 1;
  missed integer;
begin
  select * into p from public.profiles where id = p_user for update;
  if not found or p.last_active_date is null or p.last_active_date >= yesterday or p.streak_current = 0 then
    return;
  end if;
  missed := yesterday - p.last_active_date;
  if p.streak_freezes >= missed then
    update public.profiles set streak_freezes = streak_freezes - missed, last_active_date = yesterday where id = p_user;
    insert into public.notifications (user_id, kind, title, body)
    values (p_user, 'streak', 'Streak saved', format('%s freeze%s used to protect your %s-day streak.', missed, case when missed = 1 then '' else 's' end, p.streak_current));
  else
    update public.profiles set streak_current = 0 where id = p_user;
    insert into public.notifications (user_id, kind, title, body)
    values (p_user, 'streak', 'Streak ended', format('Your %s-day streak ended. One verified task starts a new one.', p.streak_current));
  end if;
end;
$$;

-- ── Assignment (§11.2) ──────────────────────────────────────────────────
-- Weighted by interests, centred on the user's comfort difficulty (nudged
-- by their recent completion rate toward ~75%), varied across categories,
-- respecting cooldowns. The daily bonus is one step above comfort.

create or replace function public.assign_tasks(p_user uuid, p_day date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_interests public.task_category[];
  v_comfort numeric;
  v_rate numeric;
  v_n integer := public.cfg_num('tasks_per_day', 6)::integer;
  v_bonus uuid;
  v_expires timestamptz := public.local_midnight(p_user, p_day + 1);
  v_count integer := 0;
begin
  select interests into v_interests from public.profiles where id = p_user;
  v_interests := coalesce(v_interests, '{}');

  select avg(t.difficulty) into v_comfort
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.user_id = p_user and u.state = 'verified' and u.assigned_on >= p_day - 14;
  select avg(case when u.state = 'verified' then 1.0 else 0.0 end) into v_rate
    from public.user_tasks u
   where u.user_id = p_user and u.assigned_on between p_day - 14 and p_day - 1 and not u.self_assigned;
  v_comfort := coalesce(v_comfort, 2)
             + case when v_rate > 0.85 then 0.5 when v_rate < 0.6 then -0.5 else 0 end;
  v_comfort := least(4, greatest(1, v_comfort));

  -- The daily bonus: a small dare, one step above comfort.
  select t.id into v_bonus
    from public.task_templates t
   where t.status = 'active' and t.proof_type <> 'geo'
     and t.difficulty >= least(5, round(v_comfort) + 1)
     and not exists (select 1 from public.user_tasks u where u.user_id = p_user and u.template_id = t.id
                      and u.assigned_at > now() - make_interval(hours => t.cooldown_hours))
   order by (t.category = any (v_interests)) desc, t.difficulty, random()
   limit 1;

  if v_bonus is not null then
    insert into public.user_tasks (user_id, template_id, is_daily_bonus, assigned_on, expires_at)
    values (p_user, v_bonus, true, p_day, v_expires)
    on conflict do nothing;
    get diagnostics v_count = row_count;
  end if;

  with candidates as (
    select t.id,
           (case when t.category = any (v_interests) then 0 else 1 end) * 1.0
         + (row_number() over (partition by t.category order by random()) - 1) * 1.5
         + abs(t.difficulty - v_comfort) * 0.7
         + random() * 0.8 as score
      from public.task_templates t
     where t.status = 'active' and t.proof_type <> 'geo'
       and t.id is distinct from v_bonus
       and not exists (select 1 from public.user_tasks u where u.user_id = p_user and u.template_id = t.id
                        and u.assigned_at > now() - make_interval(hours => t.cooldown_hours))
  ), picked as (
    select id from candidates order by score limit greatest(v_n - v_count, 0)
  ), ins as (
    insert into public.user_tasks (user_id, template_id, assigned_on, expires_at)
    select p_user, id, p_day, v_expires from picked
    on conflict do nothing
    returning template_id
  )
  update public.task_templates t set times_assigned = times_assigned + 1
    from ins where t.id = ins.template_id;

  if v_bonus is not null then
    update public.task_templates set times_assigned = times_assigned + 1 where id = v_bonus;
  end if;

  select count(*) into v_count from public.user_tasks where user_id = p_user and assigned_on = p_day and not self_assigned;
  return v_count;
end;
$$;

-- Called by the app on load (and by cron at local midnight): expires stale
-- work, settles the streak, and makes sure today's set exists.
create or replace function public.ensure_today_tasks()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_today date;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  perform public.refresh_streak(v_uid);
  update public.user_tasks set state = 'expired', resolved_at = now()
   where user_id = v_uid and state = 'active' and expires_at <= now();
  v_today := public.local_today(v_uid);
  if not exists (select 1 from public.user_tasks where user_id = v_uid and assigned_on = v_today and not self_assigned) then
    return public.assign_tasks(v_uid, v_today);
  end if;
  return 0;
end;
$$;

-- ── Verification (§11.3–11.4) ───────────────────────────────────────────
-- Internal. Credits through credit_user with an idempotency key derived
-- from the task, advances the streak, pays held referrals, notifies.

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

  return jsonb_build_object('outcome', 'verified', 'spark', e.amount, 'raw', v_raw, 'tapered', e.amount < v_raw, 'streak', v_streak, 'balance', e.balance_after);
end;
$$;

-- Client entry point for proofs. Self-declared, timer and quiz proofs are
-- decided here, on the server, against the server's clock; photo and receipt
-- proofs move to `submitted` for AI or human review.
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
      update public.user_tasks
         set state = 'submitted', proof_url = v_path, proof_data = p_proof - 'proof_url', submitted_at = now()
       where id = p_task;
      return jsonb_build_object('outcome', 'review');

    else
      raise exception 'proof_type_not_supported' using errcode = '0A000';
  end case;
end;
$$;

create or replace function public.start_task_timer(p_task uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := now();
begin
  update public.user_tasks u set timer_started_at = v_now
    from public.task_templates t
   where u.id = p_task and u.user_id = auth.uid() and u.state = 'active'
     and t.id = u.template_id and t.proof_type = 'timer';
  if not found then raise exception 'task_not_found' using errcode = 'P0002'; end if;
  return v_now;
end;
$$;

-- Pool self-assignment (§11.1), subject to cooldowns and a daily cap.
create or replace function public.self_assign_task(p_template uuid)
returns public.user_tasks language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_today date;
  t public.task_templates;
  ut public.user_tasks;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  v_today := public.local_today(v_uid);
  select * into t from public.task_templates where id = p_template and status = 'active';
  if not found then raise exception 'template_not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.user_tasks where user_id = v_uid and template_id = p_template and assigned_on = v_today) then
    raise exception 'already_assigned' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.user_tasks where user_id = v_uid and template_id = p_template
              and assigned_at > now() - make_interval(hours => t.cooldown_hours)) then
    raise exception 'cooldown' using errcode = 'P0001';
  end if;
  if (select count(*) from public.user_tasks where user_id = v_uid and assigned_on = v_today and self_assigned)
     >= public.cfg_num('self_assign_daily_cap', 6) then
    raise exception 'daily_cap' using errcode = 'P0001';
  end if;
  insert into public.user_tasks (user_id, template_id, self_assigned, assigned_on, expires_at)
  values (v_uid, p_template, true, v_today, public.local_midnight(v_uid, v_today + 1))
  returning * into ut;
  update public.task_templates set times_assigned = times_assigned + 1 where id = p_template;
  return ut;
end;
$$;

-- ── Daily login calendar (§7.1) ─────────────────────────────────────────

create or replace function public.claim_daily_login()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_today date;
  v_prev smallint;
  v_day smallint;
  v_amount integer;
  v_cal jsonb := public.cfg_json('daily_login_calendar', '[5,10,15,20,30,40,50]');
  d public.daily_logins;
  e public.ledger_entries;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  v_today := public.local_today(v_uid);
  select * into d from public.daily_logins where user_id = v_uid and day = v_today;
  if found then
    return jsonb_build_object('claimed', false, 'streak_day', d.streak_day, 'amount', d.amount);
  end if;
  select streak_day into v_prev from public.daily_logins where user_id = v_uid and day = v_today - 1;
  v_day := case when v_prev is null then 1 else (v_prev % 7) + 1 end;
  v_amount := (v_cal ->> (v_day - 1))::integer;
  insert into public.daily_logins (user_id, day, streak_day, amount) values (v_uid, v_today, v_day, v_amount);
  e := public.credit_user(v_uid, v_amount, 'daily_bonus', 'login', null, format('login:%s:%s', v_uid, v_today),
                          jsonb_build_object('streak_day', v_day));
  return jsonb_build_object('claimed', true, 'streak_day', v_day, 'amount', v_amount, 'balance', e.balance_after);
end;
$$;

-- ── Sinks (§7.2) ────────────────────────────────────────────────────────

create or replace function public.buy_streak_freeze()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_cost bigint := public.cfg_num('streak_freeze_cost', 500)::bigint;
  v_held smallint;
  e public.ledger_entries;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select streak_freezes into v_held from public.profiles where id = v_uid for update;
  if v_held >= 3 then raise exception 'freeze_cap' using errcode = 'P0001'; end if;
  e := public.credit_user(v_uid, -v_cost, 'streak_freeze', 'freeze', null, null, '{}');
  update public.profiles set streak_freezes = streak_freezes + 1 where id = v_uid;
  return jsonb_build_object('freezes', v_held + 1, 'balance', e.balance_after);
end;
$$;
