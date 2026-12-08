-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1600 · Learn: progress and course quizzes (spec §12)
--
-- Progress is one row per (user, course, lesson) plus a course-level row
-- (lesson_id null) that carries the quiz score and completion. Clients read
-- their own rows under RLS (progress_own) and write only through these
-- functions. Quiz answers stay in quiz_keys, which no client role can read;
-- grading and the reward happen here, mirroring lib/learn/grading.ts:
--
--   score  = round(100 · correct / total);  passed = score ≥ pass_pct
--   reward = course points × (1.25 if perfect), paid once per course
--
-- Prerequisites are enforced on every write, so a user can't open Green
-- Finance before Climate Foundations by calling the API directly.
--
-- Courses also unlock things (§12): advanced task templates gated on a
-- course (task_templates.requires_course, honoured by the daily picker and
-- the pool), a title per course, and, for finishing every course in a path,
-- the path's frame and title plus the Pathfinder achievement. First Lesson
-- is awarded on the first completed course. Course content itself is
-- generated into 20261202001650_learn_content.sql from lib/learn.
-- ════════════════════════════════════════════════════════════════════════

-- ── Course-gated task templates ─────────────────────────────────────────
alter table public.task_templates add column if not exists requires_course uuid references public.courses (id) on delete set null;
create index if not exists task_templates_requires_course_idx on public.task_templates (requires_course) where requires_course is not null;

create or replace function public.course_completed(p_user uuid, p_course uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_course_progress
                  where user_id = p_user and course_id = p_course and lesson_id is null and state = 'completed');
$$;

-- A template is open to a user unless it requires a course they haven't finished.
create or replace function public.template_unlocked(p_user uuid, p_template uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select t.requires_course is null or public.course_completed(p_user, t.requires_course)
                     from public.task_templates t where t.id = p_template), false);
$$;

-- The daily picker and the pool, re-declared with the course gate. Bodies
-- are otherwise identical to 20261202000400_tasks.sql.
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
     and public.template_unlocked(p_user, t.id)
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
       and public.template_unlocked(p_user, t.id)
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
  if not public.template_unlocked(v_uid, p_template) then
    raise exception 'template_locked' using errcode = 'P0001';
  end if;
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

-- True when every prerequisite course of p_course is completed by p_user.
create or replace function public.course_unlocked(p_user uuid, p_course uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(exists (
           select 1 from public.user_course_progress p
            where p.user_id = p_user and p.course_id = pre and p.lesson_id is null and p.state = 'completed')), true)
    from public.courses c, unnest(c.prerequisites) as pre
   where c.id = p_course;
$$;

-- Mark a lesson read (idempotent). Returns the course's progress.
create or replace function public.complete_lesson(p_lesson uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_course uuid;
  v_done integer;
  v_total integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  select l.course_id into v_course
    from public.lessons l join public.courses c on c.id = l.course_id
   where l.id = p_lesson and c.status = 'published';
  if v_course is null then raise exception 'lesson_not_found' using errcode = 'P0002'; end if;
  if not public.course_unlocked(v_uid, v_course) then
    raise exception 'course_locked' using errcode = 'P0001';
  end if;

  insert into public.user_course_progress (user_id, course_id, lesson_id, state, completed_at, updated_at)
  values (v_uid, v_course, p_lesson, 'completed', now(), now())
  on conflict (user_id, course_id, lesson_id) do update set updated_at = now();

  -- The course row tracks "in progress" (and where to resume) until the quiz is passed.
  insert into public.user_course_progress (user_id, course_id, lesson_id, state, updated_at)
  values (v_uid, v_course, null, 'in_progress', now())
  on conflict (user_id, course_id, lesson_id) do update set updated_at = now();

  select count(*) into v_done from public.user_course_progress
   where user_id = v_uid and course_id = v_course and lesson_id is not null and state = 'completed';
  select count(*) into v_total from public.lessons where course_id = v_course;

  return jsonb_build_object('course_id', v_course, 'lessons_done', v_done, 'lessons_total', v_total);
end;
$$;

-- Grade the end-of-course quiz and pay the reward on the first pass.
create or replace function public.submit_course_quiz(p_course uuid, p_answers smallint[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  c public.courses;
  q public.quizzes;
  k public.quiz_keys;
  v_total integer;
  v_correct integer := 0;
  v_score integer;
  v_passed boolean;
  v_perfect boolean;
  v_already boolean;
  v_lessons integer;
  v_read integer;
  v_base integer := 0;
  v_bonus integer := 0;
  v_marks boolean[] := '{}';
  e public.ledger_entries;
  i integer;
  v_unlocks jsonb := '[]';
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if exists (select 1 from public.profiles where id = v_uid and banned_until > now()) then
    raise exception 'account_restricted' using errcode = '42501';
  end if;

  select * into c from public.courses where id = p_course and status = 'published';
  if not found then raise exception 'course_not_found' using errcode = 'P0002'; end if;
  if not public.course_unlocked(v_uid, p_course) then
    raise exception 'course_locked' using errcode = 'P0001';
  end if;

  -- Every lesson must be read first: the quiz closes the course, it doesn't replace it.
  select count(*) into v_lessons from public.lessons where course_id = p_course;
  select count(*) into v_read from public.user_course_progress
   where user_id = v_uid and course_id = p_course and lesson_id is not null and state = 'completed';
  if v_read < v_lessons then raise exception 'lessons_incomplete' using errcode = 'P0001'; end if;

  select * into q from public.quizzes where course_id = p_course;
  select * into k from public.quiz_keys where quiz_id = q.id;
  if q.id is null or k.quiz_id is null then raise exception 'quiz_not_found' using errcode = 'P0002'; end if;

  v_total := coalesce(array_length(k.answers, 1), 0);
  if v_total = 0 then raise exception 'quiz_not_found' using errcode = 'P0002'; end if;
  if coalesce(array_length(p_answers, 1), 0) <> v_total then
    raise exception 'answer_every_question' using errcode = '22023';
  end if;

  for i in 1..v_total loop
    v_marks := v_marks || (p_answers[i] = k.answers[i]);
    if p_answers[i] = k.answers[i] then v_correct := v_correct + 1; end if;
  end loop;
  v_score := round(100.0 * v_correct / v_total);
  v_passed := v_score >= q.pass_pct;
  v_perfect := v_correct = v_total;

  -- Serialise attempts for this course so a double-submit can't pay twice.
  perform 1 from public.user_course_progress
   where user_id = v_uid and course_id = p_course and lesson_id is null for update;
  select exists (select 1 from public.user_course_progress
                  where user_id = v_uid and course_id = p_course and lesson_id is null and state = 'completed')
    into v_already;

  insert into public.user_course_progress (user_id, course_id, lesson_id, state, score, completed_at, updated_at)
  values (v_uid, p_course, null,
          case when v_passed then 'completed' else 'in_progress' end,
          v_score, case when v_passed then now() end, now())
  on conflict (user_id, course_id, lesson_id) do update
     set score = greatest(coalesce(public.user_course_progress.score, 0), excluded.score),
         state = case when public.user_course_progress.state = 'completed' then 'completed' else excluded.state end,
         completed_at = coalesce(public.user_course_progress.completed_at, excluded.completed_at),
         updated_at = now();

  if v_passed and not v_already then
    v_base := c.points_reward;
    e := public.credit_user(v_uid, v_base, 'learn_completed', 'course', p_course,
                            'course:' || p_course::text || ':' || v_uid::text,
                            jsonb_build_object('score', v_score, 'course', c.slug));
    v_base := e.amount; -- after the daily taper
    if v_perfect then
      v_bonus := floor(c.points_reward * 0.25);
      e := public.credit_user(v_uid, v_bonus, 'quiz_perfect', 'course', p_course,
                              'course-perfect:' || p_course::text || ':' || v_uid::text,
                              jsonb_build_object('course', c.slug));
      v_bonus := e.amount;
    end if;
    insert into public.notifications (user_id, kind, title, body, data)
    values (v_uid, 'task', 'Course complete: ' || c.title,
            format('+%s Spark%s', v_base + v_bonus, case when v_perfect then ' with the perfect-score bonus' else '' end),
            jsonb_build_object('href', '/learn/' || c.slug));
    v_unlocks := public.award_course_unlocks(v_uid, p_course);
  end if;

  return jsonb_build_object(
    'correct', v_correct, 'total', v_total, 'score', v_score,
    'passed', v_passed, 'perfect', v_perfect, 'marks', to_jsonb(v_marks),
    'already_completed', v_already,
    'reward', jsonb_build_object('base', v_base, 'bonus', v_bonus, 'total', v_base + v_bonus),
    'unlocks', v_unlocks
  );
end;
$$;

-- Grants what finishing a course opens (internal; called once per course
-- from the first passing submit). Returns [{kind, slug, name}] for the UI.
create or replace function public.award_course_unlocks(p_user uuid, p_course uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.courses;
  v_out jsonb := '[]';
  v_item public.reward_items;
  v_path_slug text;
  v_path_done boolean;
  v_courses_done integer;
  v_new boolean;
  a public.achievements;
begin
  select * into c from public.courses where id = p_course;
  v_path_slug := trim(both '-' from lower(regexp_replace(c.path, '[^A-Za-z]+', '-', 'g')));

  -- The course's own title, if it has one (slug title-course-<course slug>).
  select * into v_item from public.reward_items where slug = 'title-course-' || c.slug;
  if found then
    insert into public.user_inventory (user_id, item_id, acquired_via) values (p_user, v_item.id, 'achievement')
    on conflict (user_id, item_id) do nothing;
    get diagnostics v_new = row_count;
    if v_new then v_out := v_out || jsonb_build_object('kind', 'title', 'slug', v_item.slug, 'name', v_item.name); end if;
  end if;

  -- Advanced tasks this course opens.
  if exists (select 1 from public.task_templates where requires_course = p_course and status = 'active') then
    v_out := v_out || jsonb_build_object('kind', 'tasks', 'slug', c.slug,
               'name', (select count(*) from public.task_templates where requires_course = p_course and status = 'active')::text || ' advanced tasks');
  end if;

  -- Every published course in this path completed: the path's frame and title.
  select bool_and(public.course_completed(p_user, x.id)) into v_path_done
    from public.courses x where x.path = c.path and x.status = 'published';
  v_path_done := coalesce(v_path_done, false);
  if v_path_done then
    for v_item in select * from public.reward_items
                   where slug in ('frame-path-' || v_path_slug, 'title-path-' || v_path_slug) order by slug loop
      insert into public.user_inventory (user_id, item_id, acquired_via) values (p_user, v_item.id, 'achievement')
      on conflict (user_id, item_id) do nothing;
      get diagnostics v_new = row_count;
      if v_new then v_out := v_out || jsonb_build_object('kind', v_item.type::text, 'slug', v_item.slug, 'name', v_item.name); end if;
    end loop;
  end if;

  -- Achievements: First Lesson (one course) and Pathfinder (a full path of two or more).
  select count(*) into v_courses_done from public.user_course_progress
   where user_id = p_user and lesson_id is null and state = 'completed';
  for a in select * from public.achievements where slug in ('first-lesson', 'pathfinder') order by slug loop
    if (a.slug = 'first-lesson' and v_courses_done >= 1)
       or (a.slug = 'pathfinder' and v_path_done and (select count(*) from public.courses x where x.path = c.path) >= 2) then
      insert into public.user_achievements (user_id, achievement_id, progress, unlocked_at)
      values (p_user, a.id, 1, now())
      on conflict (user_id, achievement_id) do update set unlocked_at = now(), progress = 1
      where public.user_achievements.unlocked_at is null;
      get diagnostics v_new = row_count;
      if v_new then
        if a.points_reward > 0 then
          perform public.credit_user(p_user, a.points_reward, 'achievement', 'achievement', a.id,
                                     'achievement:' || a.slug || ':' || p_user::text, jsonb_build_object('slug', a.slug));
        end if;
        insert into public.notifications (user_id, kind, title, body, data)
        values (p_user, 'reward', 'Achievement unlocked: ' || a.name, a.description, jsonb_build_object('href', '/rewards?tab=achievements'));
        v_out := v_out || jsonb_build_object('kind', 'achievement', 'slug', a.slug, 'name', a.name);
      end if;
    end if;
  end loop;

  return v_out;
end;
$$;

-- The reward items and advanced templates themselves are content, generated
-- into 20261202001650_learn_content.sql from lib/learn/unlocks.ts.

revoke execute on function public.course_unlocked(uuid, uuid), public.course_completed(uuid, uuid),
                           public.template_unlocked(uuid, uuid), public.award_course_unlocks(uuid, uuid),
                           public.assign_tasks(uuid, date)
  from public, anon, authenticated;
grant execute on function public.complete_lesson(uuid), public.submit_course_quiz(uuid, smallint[]),
                          public.self_assign_task(uuid)
  to authenticated;
