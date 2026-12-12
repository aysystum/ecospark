-- ─────────────────────────────────────────────────────────────────────────
-- Task verification feeds the living globe.
--
-- `verify_user_task` is re-declared here for one reason: the moment a task is
-- verified, the member's coarse location emits a spark (see
-- 20261212000400_live_sparks.sql). The payout block is unchanged — the spark
-- sits in its own best-effort exception so a globe light can never fail or
-- roll back a credit.
--
-- Everything else in the function is byte-for-byte the version shipped in
-- 20261211000100_admin_expansion.sql.
-- ─────────────────────────────────────────────────────────────────────────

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

  -- The living globe (P2 §"Live Activity Sparks"). Same rule: never fail.
  begin
    perform public.spark_for_verified_task(r.id);
  exception when others then
    null;
  end;

  return jsonb_build_object('outcome', 'verified', 'spark', e.amount, 'raw', v_raw, 'tapered', e.amount < v_raw, 'streak', v_streak, 'balance', e.balance_after);
end;
$$;
