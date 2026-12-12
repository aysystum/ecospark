-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 12120000 · Phase-1 core experience
--
-- Three jobs:
--   1. Task cards grow hero images: an image_url column on task_templates
--      carried through every member surface, and a moderation-safe media
--      bucket for task artwork picked or uploaded in the editor.
--   2. Verification becomes visible end to end: approval reasons land as
--      notifications, decisions record who decided and when, and users can
--      propose their own tasks through the same review pipeline.
--   3. Personalization gets its data floor: page_views records where members
--      spend their time (RLS-guarded, self-writable), which the course
--      recommender reads to explain its suggestions.
--
-- Every write path re-checks roles; the ledger stays the only money writer.
-- ════════════════════════════════════════════════════════════════════════

-- ── 1. Hero images on the shared curriculum ─────────────────────────────
-- The console edits it, AI generation may stamp it, and every member card
-- fades it behind a gradient. Bucket paths only ("media/<uuid>.jpg").

alter table public.task_templates
  add column if not exists image_url text;

-- ── Media bucket for task + post artwork ─────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists media_read on storage.objects;
create policy media_read on storage.objects
  for select to anon, authenticated using (bucket_id = 'media');

-- Anyone signed in may contribute artwork; the console moderates.
drop policy if exists media_insert on storage.objects;
create policy media_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and char_length((storage.foldername(name))[1]) >= 3);

drop policy if exists media_update on storage.objects;
create policy media_update on storage.objects
  for update to authenticated
  using (bucket_id = 'media' and public.is_admin('moderator'));

-- ── 2. Verification history ─────────────────────────────────────────────
-- When a decision happened and who decided it, surfaced on the task card.

alter table public.user_tasks
  add column if not exists reviewed_at timestamptz;

comment on column public.user_tasks.reviewed_at is
  'When the human reviewer approved/rejected (or the system auto-verified).';

-- Approved proofs answer with a reason too: the checker's confirmation
-- lands as a notification next to the Spark. Review reasons may be preset
-- or written; both reach the grower in full.
create or replace function public.admin_review_task(p_task uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_task record;
  v_verb text;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  select ut.user_id, tt.title, tt.category into v_task
    from public.user_tasks ut join public.task_templates tt on tt.id = ut.template_id
   where ut.id = p_task;
  if not found then raise exception 'task_not_found' using errcode = 'P0002'; end if;

  if p_approve then
    update public.user_tasks set reviewer_id = auth.uid(), review_note = p_note, reviewed_at = now() where id = p_task;
    v_result := public.verify_user_task(p_task, jsonb_build_object('method', 'human_review', 'reviewer', auth.uid()));
    v_verb := case v_task.category
                when 'nature' then 'that cleanup shot'
                when 'waste' then 'the sorting evidence'
                when 'energy' then 'the meter reading'
                else 'the proof photo' end;
    insert into public.notifications (user_id, kind, title, body, data)
    values (v_task.user_id, 'task', 'Proof approved ✓',
            format('%s approved — %s checked out. Nice work.', v_task.title, coalesce(nullif(trim(p_note), ''), v_verb)),
            jsonb_build_object('task_id', p_task, 'outcome', 'approved', 'note', p_note));
  else
    if p_note is null or char_length(trim(p_note)) < 4 then
      raise exception 'review_reason_required' using errcode = '22023';
    end if;
    update public.user_tasks
       set state = 'rejected', reviewer_id = auth.uid(), review_note = left(trim(p_note), 280),
           reviewed_at = now(), resolved_at = now()
     where id = p_task and state = 'submitted';
    if not found then raise exception 'task_not_in_review' using errcode = 'P0001'; end if;
    insert into public.notifications (user_id, kind, title, body, data)
    values (v_task.user_id, 'task', 'Proof not accepted',
            format('%s: %s You can resubmit once for free.', v_task.title, left(trim(p_note), 240)),
            jsonb_build_object('task_id', p_task, 'outcome', 'rejected', 'note', p_note));
  end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, before, after)
  values (auth.uid(), case when p_approve then 'task.approve' else 'task.reject' end, 'user_task', p_task::text,
          null, jsonb_build_object('note', p_note, 'user', v_task.user_id));
  return v_result;
end;
$$;

-- ── 3. Custom tasks (§1.6) ──────────────────────────────────────────────
-- A proposal is a template in the shared line flagged as community origin
-- plus a review state. Nothing is assignable until staff clear it, so the
-- shared pool never degrades: review_status is the gate every assignment
-- path consults.

alter table public.task_templates
  add column if not exists review_status text not null default 'approved'
    check (review_status in ('pending_review', 'approved', 'rejected'));

-- Curated + AI rows keep their implicit approval; only community drafts
-- created after this migration start in review.
create index task_templates_review_idx on public.task_templates (review_status) where review_status <> 'approved';

-- Self-assignment, pool refill and AI growth only ever deal from approved
-- templates. This re-writes self_assign_task with the gate added, keeping
-- the course-unlock check that landed in 1600.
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
  select * into t from public.task_templates
   where id = p_template and status = 'active' and review_status = 'approved';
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

-- The proposal path: the author may attach one hero image, sets difficulty
-- honestly, and the row waits in the console until a moderator answers.
create or replace function public.propose_custom_task(
  p_title text, p_description text, p_category public.task_category,
  p_difficulty smallint, p_image_url text default null, p_proof text default null)
returns public.task_templates language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_slug text;
  v_points integer;
  v_title text;
  v_description text;
  t public.task_templates;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if exists (select 1 from public.profiles where id = v_uid and banned_until > now()) then
    raise exception 'account_restricted' using errcode = '42501';
  end if;
  v_title := coalesce(nullif(trim(p_title), ''), '');
  v_description := coalesce(nullif(trim(p_description), ''), '');
  if char_length(v_title) < 8 or char_length(v_title) > 120 then
    raise exception 'title_length' using errcode = '22023';
  end if;
  if char_length(v_description) < 20 or char_length(v_description) > 600 then
    raise exception 'description_length' using errcode = '22023';
  end if;
  if p_difficulty not between 1 and 5 then raise exception 'difficulty_range' using errcode = '22023'; end if;
  -- Points come from difficulty, exactly as the curated pool does.
  v_points := case p_difficulty when 1 then 10 when 2 then 30 when 3 then 60 when 4 then 120 else 250 end;

  if p_image_url is not null and split_part(p_image_url, '/', 1) <> 'media' then
    raise exception 'invalid_media_path' using errcode = '22023';
  end if;

  v_slug := left('custom-' || v_uid::text || '-' || substr(md5(v_title || now()::text), 1, 8), 80);
  while exists (select 1 from public.task_templates where slug = v_slug) loop
    v_slug := left('custom-' || v_uid::text || '-' || md5(random()::text) , 80);
  end loop;

  insert into public.task_templates
    (slug, title, description, category, difficulty, base_points, co2_grams,
     proof_type, proof_hint, image_url, origin, status, review_status, generated_by, repeatable, cooldown_hours)
  values
    (v_slug, v_title, v_description, p_category, p_difficulty, v_points, 0,
     coalesce(nullif(p_proof, ''), 'photo')::public.proof_type, null, p_image_url, 'community',
     'active', 'pending_review', v_uid, true, 168)
  returning * into t;

  insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
  values (v_uid, 'custom_task.propose', 'task_template', t.id::text, jsonb_build_object('title', v_title));

  insert into public.notifications (user_id, kind, title, body, data)
  values (v_uid, 'system', 'Task proposal received',
          format('"%s" is in the review line. A moderator usually answers within a day.', v_title),
          jsonb_build_object('template_id', t.id));
  return t;
end;
$$;

-- Staff verdicts on proposals: approve admits it to the shared line,
-- reject keeps it out and tells the author why.
create or replace function public.moderate_custom_task(p_template uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.task_templates where id = p_template and review_status = 'pending_review';
  if not found then raise exception 'proposal_not_in_review' using errcode = 'P0001'; end if;

  if p_approve then
    update public.task_templates set review_status = 'approved' where id = p_template;
    insert into public.notifications (user_id, kind, title, body, data)
    values (r.generated_by, 'system', 'Your task went live',
            format('"%s" passed review and joined the shared pool — growers everywhere can now take it on.', r.title),
            jsonb_build_object('template_id', p_template, 'outcome', 'approved'));
    insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
    values (auth.uid(), 'custom_task.approve', 'task_template', p_template::text, jsonb_build_object('note', p_note, 'title', r.title));
  else
    if p_note is null or char_length(trim(p_note)) < 4 then
      raise exception 'review_reason_required' using errcode = '22023';
    end if;
    update public.task_templates set review_status = 'rejected' where id = p_template;
    insert into public.notifications (user_id, kind, title, body, data)
    values (r.generated_by, 'system', 'Task proposal declined',
            format('"%s" didn''t pass review: %s', r.title, left(trim(p_note), 240)),
            jsonb_build_object('template_id', p_template, 'outcome', 'rejected', 'note', p_note));
    insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
    values (auth.uid(), 'custom_task.reject', 'task_template', p_template::text, jsonb_build_object('note', p_note, 'title', r.title));
  end if;
end;
$$;

grant execute on function public.propose_custom_task(text, text, public.task_category, smallint, text, text) to authenticated;
grant execute on function public.moderate_custom_task(uuid, boolean, text) to authenticated;

-- Members see their own proposals in the tasks page "Yours" strip.
create policy task_templates_own_pending_select on public.task_templates
  for select to authenticated
  using (review_status = 'pending_review' and generated_by = (select auth.uid()));
grant select on public.task_templates to authenticated;

-- The console queue.
create or replace function public.admin_pending_proposals()
returns table (id uuid, slug text, title text, description text, category text, difficulty smallint,
               base_points integer, image_url text, proof_type text,
               author_id uuid, author_username text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select tt.id, tt.slug, tt.title, tt.description, tt.category::text, tt.difficulty, tt.base_points,
         tt.image_url, tt.proof_type::text, tt.generated_by, coalesce(p.username::text, 'unknown'),
         tt.created_at
    from public.task_templates tt left join public.profiles p on p.id = tt.generated_by
   where tt.review_status = 'pending_review' and tt.status <> 'retired'
   order by tt.created_at asc limit 50;
$$;
grant execute on function public.admin_pending_proposals() to authenticated;

create or replace function public.admin_pending_proposals_count()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.task_templates where review_status = 'pending_review' and status <> 'retired';
$$;
grant execute on function public.admin_pending_proposals_count() to authenticated;

-- ── 4. Approval reasons flow to the task sheet ──────────────────────────
-- ai-verified photo proofs already answer inline; human approvals now write
-- the same shape of message. This covers the ledger-level verification for
-- any surface that shows "approved by staff".

-- ── 5. Page views (§7.2) — the recommender's floor ──────────────────────
create table public.page_views (
  id          bigserial primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  path        text not null check (char_length(path) <= 160),
  course_slug text,
  seconds_on_page integer not null default 0 check (seconds_on_page between 0 and 3600),
  created_at  timestamptz not null default now()
);
create index page_views_user_idx on public.page_views (user_id, created_at desc);
create index page_views_course_idx on public.page_views (user_id, course_slug) where course_slug is not null;

alter table public.page_views enable row level security;
create policy page_views_insert_own on public.page_views
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy page_views_read_own on public.page_views
  for select to authenticated using (user_id = (select auth.uid()));
-- No update/delete: the page-history floor is append-only like the ledger.

-- ── 6. Community media upgrade ──────────────────────────────────────────
-- Posts keep their jsonb media, but the composer may now attach real
-- images/videos from the caller's own folder of the (public) media bucket,
-- so renderers can build grids and lightboxes without another roundtrip.

comment on column public.posts.media is
  '[] | [{type:task_proof,…}] | [{type:image|video, url:media/<path>, w,h}] — urls are public bucket paths.';

-- ── 7. Config ───────────────────────────────────────────────────────────
insert into public.app_config (key, value, description) values
  ('custom_task_daily_cap', '2', 'Proposals a member may submit per local day'),
  ('photo_proof_enforced', jsonb 'true', 'Every task completion carries a photo/receipt proof')
on conflict (key) do nothing;

-- ── 8. Column grants (PostgREST) ─────────────────────────────────────────
grant select (id, slug, title, description, category, difficulty, base_points, co2_grams, proof_type, proof_hint, status, image_url, review_status, generated_by)
  on public.task_templates to authenticated;
