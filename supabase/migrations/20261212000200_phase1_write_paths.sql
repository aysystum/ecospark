-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 12120002 · Phase-1 write paths
--
--   1. Photo proofs become mandatory for self-declared completions: the
--      checkmark-only path is retired. The photo rides the same private
--      proofs folder and the same ledger path does the paying.
--   2. Posts may carry real media (images / videos) from the public media
--      bucket, so the feed can render grids and lightboxes.
--   3. Staff controls gain the missing pieces: role management, profile
--      edits, and bulk suspension.
-- ════════════════════════════════════════════════════════════════════════

-- ── 1. Self-declared proofs carry a photo ────────────────────────────────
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
  v_out jsonb;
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
      -- Photo-mandatory self-declaration: the trust label describes the
      -- declaration, the photo is still the evidence on file.
      v_path := p_proof ->> 'proof_url';
      if v_path is null or split_part(v_path, '/', 1) <> v_uid::text then
        raise exception 'photo_required' using errcode = '22023';
      end if;
      update public.user_tasks set proof_url = v_path, proof_data = p_proof - 'proof_url' where id = p_task;
      return public.verify_user_task(p_task, jsonb_build_object('method', 'self_declared_photo'));

    when 'timer' then
      -- The walk is still server-timed; a photo of the moment strengthens it
      -- but never gates it.
      v_path := p_proof ->> 'proof_url';
      if v_path is not null and split_part(v_path, '/', 1) = v_uid::text then
        update public.user_tasks set proof_url = v_path where id = p_task;
      end if;
      v_min := coalesce((r.proof_config ->> 'min_seconds')::integer, 1200);
      if r.timer_started_at is null then raise exception 'timer_not_started' using errcode = 'P0001'; end if;
      v_elapsed := extract(epoch from now() - r.timer_started_at);
      if v_elapsed < v_min then
        return jsonb_build_object('outcome', 'rejected', 'resubmit', true,
          'reason', format('The server counted %s of %s minutes.', floor(v_elapsed / 60), v_min / 60));
      end if;
      return public.verify_user_task(p_task, jsonb_build_object('method', 'timer', 'elapsed_seconds', floor(v_elapsed)));

    when 'quiz' then
      v_path := p_proof ->> 'proof_url';
      if v_path is not null and split_part(v_path, '/', 1) = v_uid::text then
        update public.user_tasks set proof_url = v_path where id = p_task;
      end if;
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
        v_out := public.verify_user_task(p_task, v_ai - 'decision');
        return v_out || jsonb_build_object('ai_reason', v_ai ->> 'reason');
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
          'reason', coalesce(v_ai ->> 'reason', 'That photo did not show this task being done.'),
          'ai_generated', coalesce((v_ai ->> 'ai_generated')::boolean, false),
          'ai_confidence', v_ai -> 'ai_confidence');
      end if;

      update public.user_tasks
         set state = 'submitted', proof_url = v_path,
             proof_data = p_proof - 'proof_url' - 'ai_verdict',
             ai_verdict = v_ai, submitted_at = now()
       where id = p_task;
      return jsonb_build_object('outcome', 'review', 'ai_reason', v_ai ->> 'reason');

    else
      raise exception 'proof_type_not_supported' using errcode = '0A000';
  end case;
end;
$$;

-- ── 2. Posts with media ──────────────────────────────────────────────────
drop function if exists public.create_post(text, text, uuid);
create or replace function public.create_post(p_body text, p_visibility text default 'public', p_task uuid default null, p_media jsonb default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_vis text := coalesce(p_visibility, 'public');
  v_media jsonb := '[]'::jsonb;
  v_kind text := 'update';
  v_recent integer;
  v_id uuid;
  t record;
  m jsonb;
begin
  if v_vis not in ('public', 'followers', 'private') then raise exception 'invalid_visibility' using errcode = '22023'; end if;
  if v_body is not null and char_length(v_body) > 2000 then raise exception 'post_too_long' using errcode = '22023'; end if;
  if v_body is not null and regexp_replace(v_body, E'[\\n\\r\\t]', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'invalid_characters' using errcode = '22023';
  end if;

  if p_task is not null then
    select u.id, u.points_awarded, tt.title, tt.category, tt.co2_grams into t
      from public.user_tasks u join public.task_templates tt on tt.id = u.template_id
     where u.id = p_task and u.user_id = me.id and u.state = 'verified';
    if not found then raise exception 'proof_not_found' using errcode = 'P0002'; end if;
    if exists (select 1 from public.posts where author_id = me.id and deleted_at is null
                 and media @> jsonb_build_array(jsonb_build_object('task_id', t.id))) then
      raise exception 'proof_already_shared' using errcode = 'P0001';
    end if;
    v_kind := 'task_proof';
    v_media := jsonb_build_array(jsonb_build_object(
      'type', 'task_proof', 'task_id', t.id, 'title', t.title, 'category', t.category,
      'spark', coalesce(t.points_awarded, 0), 'co2_grams', coalesce(t.co2_grams, 0)));
  end if;

  -- Attached photos/videos: only paths already sitting inside the poster's
  -- own uploads area of the public media bucket are accepted.
  if jsonb_typeof(p_media) = 'array' then
    for m in select * from jsonb_array_elements(p_media) loop
      continue when coalesce(m ->> 'url', '') !~ '^posts/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/';
      v_media := v_media || jsonb_build_array(jsonb_build_object(
        'type', m ->> 'type', 'url', m ->> 'url', 'w', m -> 'w', 'h', m -> 'h'));
      exit when jsonb_array_length(v_media) >= 5;
    end loop;
  end if;

  if v_body is null and jsonb_array_length(v_media) = 0 then raise exception 'post_empty' using errcode = '22023'; end if;

  -- §25: content rate limits scale with tier.
  select count(*) into v_recent from public.posts
   where author_id = me.id and kind in ('update', 'task_proof') and created_at > now() - interval '1 hour';
  if v_recent >= public.social_limit('post', me.tier) then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  -- The same words twice in ten minutes is a double submit, not a new post.
  if v_body is not null and exists (select 1 from public.posts where author_id = me.id and deleted_at is null
                                      and body = v_body and created_at > now() - interval '10 minutes') then
    raise exception 'duplicate_post' using errcode = 'P0001';
  end if;

  insert into public.posts (author_id, body, media, kind, visibility, moderation)
  values (me.id, v_body, v_media, v_kind, v_vis, 'pending')
  returning id into v_id;
  return v_id;
end;
$$;

-- ── 3. Staff controls ────────────────────────────────────────────────────
-- Role management writes auth.users.raw_app_meta_data.app_role, which only
-- the service-role key can touch — so it lives in the app layer
-- (app/admin/actions.ts), not in SQL. The audit row is written there too.

-- Profile edits run as SECURITY DEFINER over public.profiles only.
create or replace function public.admin_update_profile(p_user uuid, p_display_name text, p_bio text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before jsonb;
begin
  if not public.is_admin('support') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_display_name is not null and (char_length(trim(p_display_name)) < 2 or char_length(trim(p_display_name)) > 40) then
    raise exception 'name_length' using errcode = '22023';
  end if;
  if p_bio is not null and char_length(p_bio) > 280 then raise exception 'bio_length' using errcode = '22023'; end if;
  select jsonb_build_object('display_name', display_name, 'bio', bio) into v_before from public.profiles where id = p_user;
  update public.profiles
     set display_name = coalesce(nullif(trim(p_display_name), ''), display_name),
         bio = coalesce(p_bio, bio)
   where id = p_user;
  if not found then raise exception 'user_not_found' using errcode = 'P0002'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, before, after)
  values (auth.uid(), 'user.profile', 'profile', p_user::text, v_before,
          jsonb_build_object('display_name', p_display_name, 'bio', p_bio));
end;
$$;

-- Bulk suspension (moderator+): one decision, many accounts, one audit row.
create or replace function public.admin_bulk_suspend(p_users uuid[], p_days integer, p_note text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_days not between 1 and 365 then raise exception 'days_range' using errcode = '22023'; end if;
  if p_note is null or char_length(trim(p_note)) < 4 then raise exception 'review_reason_required' using errcode = '22023'; end if;
  update public.profiles
     set banned_until = now() + make_interval(days => p_days), ban_reason = left(trim(p_note), 280)
   where id = any(p_users) and banned_until < now();
  get diagnostics v_count = row_count;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
  values (auth.uid(), 'user.bulk_suspend', 'profile', array_to_string(p_users, ','), jsonb_build_object('days', p_days, 'note', p_note, 'affected', v_count));
  return v_count;
end;
$$;

grant execute on function public.admin_update_profile(uuid, text, text) to authenticated;
grant execute on function public.admin_bulk_suspend(uuid[], integer, text) to authenticated;
grant execute on function public.create_post(text, text, uuid, jsonb) to authenticated;

-- The friendly error for the new photo gate.
insert into public.app_config (key, value, description) values
  ('community_media_max', '5', 'Attachments per post (images/videos from the poster''s uploads)')
on conflict (key) do nothing;
