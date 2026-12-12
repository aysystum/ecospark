-- ─────────────────────────────────────────────────────────────────────────
-- Only the daily bonus races the clock.
--
-- Both the bonus and the ordinary line used to share one `expires_at` at local
-- midnight, so every card carried a countdown and the page read as a wall of
-- deadlines. The product rule is narrower than that: the *daily bonus* is the
-- timed dare — the one task a day with a hard close — while the ordinary line
-- stays open until the day rolls over and quietly refills as it is worked
-- through. So:
--
--   * a daily bonus keeps `expires_at` at the local midnight close;
--   * an ordinary task stores NULL, which the UI reads as "no countdown".
--
-- Expiry sweeps already treat NULL as "never expires", and `assign_tasks`
-- re-qualifies a NULL row when the day turns, so nothing is stranded.
-- ─────────────────────────────────────────────────────────────────────────

-- ── 0. The column may hold "no deadline" ─────────────────────────────────
-- `expires_at` was NOT NULL because every task used to be timed. The open
-- line is now genuinely open-ended, so NULL is a real state and must be
-- allowed. Nothing else changes shape.

alter table public.user_tasks alter column expires_at drop not null;

-- ── 1. The assignment path ────────────────────────────────────────────────
-- Re-declares assign_tasks with two changes: the bonus keeps the deadline,
-- and the ordinary picks carry NULL. Everything else — comfort scoring,
-- interests, cooldowns, the cap — is unchanged from the shipped version.

create or replace function public.assign_tasks(p_user uuid, p_day date default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_day date := coalesce(p_day, public.local_today(p_user));
  v_expires timestamptz := public.local_midnight(p_user, v_day + 1);
  v_tier smallint;
  v_prestige smallint;
  v_interests public.task_category[];
  v_comfort numeric := 3;
  v_bonus uuid;
  v_target integer := 5;
  v_count integer := 0;
  v_categories public.task_category[] := array['energy','water','waste','transport','food','nature','community','learning']::public.task_category[];
begin
  select tier, prestige, coalesce(interests, '{}'::public.task_category[])
    into v_tier, v_prestige, v_interests
    from public.profiles where id = p_user;
  if not found then raise exception 'profile_not_found' using errcode = 'P0002'; end if;

  -- Comfort: the difficulty the member actually completes, nudged up by tier
  -- and prestige, clamped to the 1..5 scale.
  select coalesce(avg(t.difficulty), 3) into v_comfort
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.user_id = p_user and u.state = 'verified' and u.resolved_at > now() - interval '30 days';
  v_comfort := least(4 + v_prestige * 0.1, greatest(1, round(v_comfort + v_tier * 0.2)));

  -- The daily bonus: a small dare, one step above comfort, timed.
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
    values (p_user, v_bonus, true, v_day, v_expires)
    on conflict do nothing;
    get diagnostics v_count = row_count;
  end if;

  -- The ordinary line: no deadline. It refills as it is worked (see
  -- maybe_refill_today_tasks) and resets when the local day turns.
  with candidates as (
    select t.id,
           (case when t.category = any (v_interests) then 0 else 1 end) * 1.0
         + (row_number() over (partition by t.category order by random()) - 1) * 1.5
         + abs(t.difficulty - v_comfort) * 0.7
         + random() * 0.8 as score
      from public.task_templates t
     where t.status = 'active'
       and t.proof_type <> 'geo'
       and t.difficulty between greatest(1, v_comfort - 2) and least(5, v_comfort + 2)
       and not exists (
         select 1 from public.user_tasks u
          where u.user_id = p_user and u.template_id = t.id
            and u.assigned_at > now() - make_interval(hours => t.cooldown_hours))
  ), picked as (
    select id, row_number() over (order by score) as rn from candidates
  )
  insert into public.user_tasks (user_id, template_id, assigned_on, expires_at, is_daily_bonus)
  select p_user, id, v_day, null, false
    from picked
   where rn <= v_target
  on conflict (user_id, template_id, assigned_on) do nothing;

  get diagnostics v_count = row_count;

  -- Backfill safely: the unique key above means a re-run adds nothing.
  update public.user_tasks
     set expires_at = null
   where user_id = p_user and assigned_on = v_day and not is_daily_bonus;

  return v_count;
end;
$$;

-- ── 2. The existing rows ─────────────────────────────────────────────────
-- Clear the deadline on today's (and later) ordinary tasks so the cards stop
-- showing a countdown immediately, without a redeploy of the page.

update public.user_tasks
   set expires_at = null
 where not is_daily_bonus
   and state in ('active', 'submitted')
   and expires_at is not null;

-- ── 3. Expiry sweep must not touch the open line ─────────────────────────
-- It already skips NULL, and nothing else here needs to change. This comment
-- exists so the next reader knows the sweep's behaviour is intentional.

grant execute on function public.assign_tasks(uuid, date) to authenticated;
