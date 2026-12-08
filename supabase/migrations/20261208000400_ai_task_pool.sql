-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 08000400 · the AI task pool
--
-- The pool is a curriculum, not a shuffle. Every template carries a
-- `pool_seq`, and assignment walks that sequence from wherever the person
-- left off — so two growers who join a week apart meet the same tasks in the
-- same order, and AI-generated tasks slot in at the end of the line.
--
-- Also here: submit_task_proof() learns to consume a vision verdict, so a
-- photo can be paid instantly, bounced with a reason, or held for a human.
-- ════════════════════════════════════════════════════════════════════════

-- ── Order in the line ───────────────────────────────────────────────────

create sequence if not exists public.task_pool_seq as bigint start 1;

alter table public.task_templates add column if not exists pool_seq bigint;

-- Existing templates keep the order they were written in.
with ordered as (
  select id, row_number() over (order by created_at, id) as rn
    from public.task_templates
   where pool_seq is null
)
update public.task_templates t
   set pool_seq = o.rn
  from ordered o
 where t.id = o.id;

select setval(
  'public.task_pool_seq',
  (select coalesce(max(pool_seq), 0) from public.task_templates) + 1,
  false
);

alter table public.task_templates alter column pool_seq set default nextval('public.task_pool_seq');
alter table public.task_templates alter column pool_seq set not null;

create unique index if not exists task_templates_pool_seq_key on public.task_templates (pool_seq);
create index if not exists task_templates_pool_walk_idx on public.task_templates (status, pool_seq);

comment on column public.task_templates.pool_seq is
  'Position in the shared curriculum. Assignment walks this in order so every grower meets the same tasks.';

-- ── Assignment: walk the line ───────────────────────────────────────────
-- Replaces the interest/random weighted pick. The daily bonus stays adaptive
-- (one step above comfort), but the main set is the next N tasks in the pool
-- after the person's cursor, wrapping around only once the pool is exhausted.

create or replace function public.assign_tasks(p_user uuid, p_day date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_comfort numeric;
  v_rate numeric;
  v_n integer := public.cfg_num('tasks_per_day', 6)::integer;
  v_bonus uuid;
  v_cursor bigint := 0;
  v_expires timestamptz := public.local_midnight(p_user, p_day + 1);
  v_count integer := 0;
begin
  -- Where this grower is in the line. Only the sequential set moves the
  -- cursor: a bonus dare or a self-picked task must never skip the rest.
  select coalesce(max(t.pool_seq), 0) into v_cursor
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.user_id = p_user and not u.is_daily_bonus and not u.self_assigned;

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
     and public.template_unlocked(p_user, t.id)
     and not exists (select 1 from public.user_tasks u where u.user_id = p_user and u.template_id = t.id
                      and u.assigned_at > now() - make_interval(hours => t.cooldown_hours))
   order by t.pool_seq
   limit 1;

  if v_bonus is not null then
    insert into public.user_tasks (user_id, template_id, is_daily_bonus, assigned_on, expires_at)
    values (p_user, v_bonus, true, p_day, v_expires)
    on conflict do nothing;
    get diagnostics v_count = row_count;
  end if;

  with pool as (
    select t.id,
           case when t.pool_seq > v_cursor then 0 else 1 end as lap,
           t.pool_seq
      from public.task_templates t
     where t.status = 'active' and t.proof_type <> 'geo'
       and t.id is distinct from v_bonus
       and public.template_unlocked(p_user, t.id)
       and not exists (select 1 from public.user_tasks u where u.user_id = p_user and u.template_id = t.id
                        and u.assigned_at > now() - make_interval(hours => t.cooldown_hours))
  ), picked as (
    select id from pool
     order by lap, pool_seq
     limit greatest(v_n - v_count, 0)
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

-- How far the pool can carry the world before it needs more tasks.
create or replace function public.task_pool_stats()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'total',       (select count(*) from public.task_templates),
    'active',      (select count(*) from public.task_templates where status = 'active'),
    'ai',          (select count(*) from public.task_templates where origin = 'ai'),
    'drafts',      (select count(*) from public.task_templates where status = 'draft'),
    'flagged',     (select count(*) from public.task_templates where status = 'flagged_duplicate'),
    'photo',       (select count(*) from public.task_templates where status = 'active' and proof_type = 'photo'),
    'assigned',    (select coalesce(sum(times_assigned), 0) from public.task_templates),
    'completed',   (select coalesce(sum(times_completed), 0) from public.task_templates),
    'waiting',     (select count(*) from public.user_tasks where state = 'submitted'),
    'last_ai_at',  (select max(created_at) from public.task_templates where origin = 'ai')
  );
$$;

grant execute on function public.task_pool_stats() to authenticated, service_role;

-- ── Proofs: the vision verdict ──────────────────────────────────────────
-- A photo may arrive with `ai_verdict` from the vision route:
--   { decision: 'verified' | 'rejected' | 'review', confidence, reason,
--     ai_generated, ai_confidence, model, provider }
-- 'verified' pays immediately through the normal path, 'rejected' bounces with
-- the model's reason and one resubmission, and anything else (or no verdict at
-- all, when every provider is down) goes to the human queue exactly as before.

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
        return public.verify_user_task(p_task, v_ai - 'decision');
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
          'reason', coalesce(v_ai ->> 'reason', 'That photo did not show this task being done.'));
      end if;

      update public.user_tasks
         set state = 'submitted', proof_url = v_path,
             proof_data = p_proof - 'proof_url' - 'ai_verdict',
             ai_verdict = v_ai, submitted_at = now()
       where id = p_task;
      return jsonb_build_object('outcome', 'review');

    else
      raise exception 'proof_type_not_supported' using errcode = '0A000';
  end case;
end;
$$;

-- ── Admin: retire a duplicate without losing history ────────────────────
-- A flagged template leaves the pool but stays readable, and any user_tasks
-- row that already points at it keeps its foreign key.
create or replace function public.admin_flag_duplicate(p_template uuid, p_duplicate_of uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_template = p_duplicate_of then raise exception 'invalid_pair' using errcode = '22023'; end if;
  update public.task_templates
     set status = 'flagged_duplicate', duplicate_of = p_duplicate_of
   where id = p_template and status <> 'retired';
  if not found then raise exception 'template_not_found' using errcode = 'P0002'; end if;
end;
$$;

grant execute on function public.admin_flag_duplicate(uuid, uuid) to authenticated;
