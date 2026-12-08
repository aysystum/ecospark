-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1100 · realtime, storage, social counters, scheduled jobs
-- Spec §6.3, §8, §11.3, §13, §16.
-- ════════════════════════════════════════════════════════════════════════

-- ── Realtime CDC for state the user owns (§8) ───────────────────────────
-- Clients subscribe filtered by user_id; RLS does the isolation.
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['wallets', 'user_tasks', 'notifications', 'perp_positions', 'messages', 'world_events'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ── Storage (§11.3) ─────────────────────────────────────────────────────
-- Proof photos: private, owner folder = auth.uid(), images only, 12 MB cap.
-- The app re-encodes every upload, which strips EXIF/GPS before storage.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proofs', 'proofs', false, 12582912, array['image/jpeg', 'image/png', 'image/webp']),
       ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy proofs_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy proofs_read_own on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin('moderator')));
create policy proofs_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy avatars_read on storage.objects for select to anon, authenticated using (bucket_id = 'avatars');
create policy avatars_write_own on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatars_update_own on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatars_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ── Social counters and moderation gate (§16) ───────────────────────────

create or replace function public.post_likes_counter()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set like_count = like_count + 1 where id = new.post_id;
  else
    update public.posts set like_count = greatest(like_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end;
$$;
create trigger post_likes_count after insert or delete on public.post_likes
  for each row execute function public.post_likes_counter();

create or replace function public.comments_counter()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.posts set comment_count = comment_count + 1 where id = new.post_id;
  return null;
end;
$$;
create trigger comments_count after insert on public.comments
  for each row execute function public.comments_counter();

-- Posts and comments are stamped with their author server-side, and enter
-- moderation. Until the AI moderation route is configured (§21.3), posts
-- are approved on insert when app_config.moderation_required is false.
create or replace function public.posts_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.author_id := auth.uid();
  new.moderation := case when coalesce((public.cfg_json('moderation_required', 'false'))::boolean, false) then 'pending' else 'approved' end;
  return new;
end;
$$;
create trigger posts_stamp before insert on public.posts
  for each row execute function public.posts_before_insert();

create or replace function public.comments_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.author_id := auth.uid();
  return new;
end;
$$;
create trigger comments_stamp before insert on public.comments
  for each row execute function public.comments_before_insert();

create or replace function public.messages_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.sender_id := auth.uid();
  return new;
end;
$$;
create trigger messages_stamp before insert on public.messages
  for each row execute function public.messages_before_insert();

-- ── Scheduled jobs (§13, §5.2) ──────────────────────────────────────────
-- pg_cron is optional on Supabase; enable it under Database → Extensions
-- and re-run this block. Jobs that belong to later phases are honest stubs.

create or replace function public.job_weekly_close()
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Phase 5: freeze the season, rank with the reached_at tie-break, pay
  -- leaderboardPrize() through credit_user with per-rank idempotency keys,
  -- open the next season — all in one transaction (§13.1).
  raise notice 'job_weekly_close: not yet implemented (Phase 5)';
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('es-weekly-scores', '* * * * *', 'select public.refresh_weekly_scores()');
    perform cron.schedule('es-reconcile', '17 3 * * *', 'select public.run_reconciliation()');
    perform cron.schedule('es-weekly-close', '59 23 * * 0', 'select public.job_weekly_close()');
  else
    raise notice 'pg_cron not available — schedule jobs after enabling it';
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;

-- Targeted: a blanket revoke here would undo the grants made in 1000.
revoke execute on function public.post_likes_counter(), public.comments_counter(), public.posts_before_insert(),
                           public.comments_before_insert(), public.messages_before_insert(), public.job_weekly_close()
  from public, anon, authenticated;
