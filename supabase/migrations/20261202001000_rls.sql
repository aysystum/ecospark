-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1000 · row-level security, column grants, function grants
-- Spec §6.1. Default posture: deny. Every table has RLS; anything that
-- creates, destroys or moves Spark is reachable only through SECURITY
-- DEFINER functions. Supabase grants ALL on new objects to anon and
-- authenticated by default, so this migration revokes first, then grants.
-- ════════════════════════════════════════════════════════════════════════

-- RLS on every table in public, no exceptions.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    -- ENABLE, not FORCE: the SECURITY DEFINER economy functions run as the
    -- table owner and must not be subject to client policies.
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- Start from nothing for client roles; grant back deliberately below.
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant usage on schema public to anon, authenticated;

-- ── Helper: own-row predicate ───────────────────────────────────────────
-- (select auth.uid()) is evaluated once per statement, not per row.

-- ── Profiles (public by design; private columns are owner-only) ─────────
grant select (id, username, display_name, avatar_url, bio, country, tier, lifetime_points, prestige,
              streak_current, streak_best, equipped, referral_code, created_at)
  on public.profiles to anon, authenticated;
grant update (display_name, avatar_url, bio, country, timezone, settings, home_lat, home_lon)
  on public.profiles to authenticated;

create policy profiles_read on public.profiles for select to anon, authenticated
  using (deleted_at is null or id = (select auth.uid()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- The owner's full row, including private columns, via one definer function.
create or replace function public.get_my_profile()
returns public.profiles language sql stable security definer set search_path = '' as $$
  select * from public.profiles where id = auth.uid();
$$;

create policy reserved_admin on public.usernames_reserved for all to authenticated
  using (public.is_admin('moderator')) with check (public.is_admin('moderator'));
grant select, insert, delete on public.usernames_reserved to authenticated;

-- ── Wallet, ledger, referrals, logins: read your own, write nothing ─────
grant select on public.wallets, public.ledger_entries, public.daily_logins, public.pending_referrals to authenticated;
create policy wallets_own on public.wallets for select to authenticated using (user_id = (select auth.uid()));
create policy ledger_own on public.ledger_entries for select to authenticated using (user_id = (select auth.uid()));
create policy logins_own on public.daily_logins for select to authenticated using (user_id = (select auth.uid()));
create policy referrals_own on public.pending_referrals for select to authenticated
  using (referrer_id = (select auth.uid()) or referee_id = (select auth.uid()));

-- ── Notifications: read, mark read, delete your own ─────────────────────
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_read on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_mark on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy notifications_delete on public.notifications for delete to authenticated using (user_id = (select auth.uid()));

-- ── Config: readable (prices and constants are not secret), owner-writable
grant select on public.app_config, public.feature_flags to anon, authenticated;
grant insert, update, delete on public.app_config, public.feature_flags to authenticated;
create policy config_read on public.app_config for select to anon, authenticated using (true);
create policy config_write on public.app_config for all to authenticated using (public.is_admin('owner')) with check (public.is_admin('owner'));
create policy flags_read on public.feature_flags for select to anon, authenticated using (true);
create policy flags_write on public.feature_flags for all to authenticated using (public.is_admin('owner')) with check (public.is_admin('owner'));

grant select on public.app_config_history, public.admin_audit_log, public.ledger_reconciliation_runs to authenticated;
create policy config_history_admin on public.app_config_history for select to authenticated using (public.is_admin('owner'));
create policy audit_admin on public.admin_audit_log for select to authenticated using (public.is_admin('support'));
create policy reconcile_admin on public.ledger_reconciliation_runs for select to authenticated using (public.is_admin('owner'));

-- ── Tasks ───────────────────────────────────────────────────────────────
grant select on public.task_templates to anon, authenticated;
grant insert, update on public.task_templates to authenticated;
create policy templates_read on public.task_templates for select to anon, authenticated
  using (status = 'active' or public.is_admin('moderator'));
create policy templates_admin on public.task_templates for all to authenticated
  using (public.is_admin('moderator')) with check (public.is_admin('moderator'));
-- task_quiz_keys: no grants, no policies — server-only.

grant select on public.user_tasks to authenticated;
create policy user_tasks_own on public.user_tasks for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin('moderator'));

-- ── Learn ───────────────────────────────────────────────────────────────
grant select on public.courses, public.lessons, public.quizzes to anon, authenticated;
create policy courses_read on public.courses for select to anon, authenticated
  using ((status = 'published' and (publish_at is null or publish_at <= now())) or public.is_admin('moderator'));
create policy lessons_read on public.lessons for select to anon, authenticated
  using (exists (select 1 from public.courses c where c.id = course_id and c.status = 'published'));
create policy quizzes_read on public.quizzes for select to anon, authenticated using (true);
-- quiz_keys: server-only.
grant select on public.user_course_progress to authenticated;
create policy progress_own on public.user_course_progress for select to authenticated using (user_id = (select auth.uid()));

-- ── Rewards: catalogue and drop tables are public (published odds) ──────
grant select on public.reward_items, public.loot_box_tables, public.achievements to anon, authenticated;
create policy rewards_read on public.reward_items for select to anon, authenticated using (true);
create policy loot_tables_read on public.loot_box_tables for select to anon, authenticated using (true);
create policy achievements_read on public.achievements for select to anon, authenticated
  using (not hidden or exists (select 1 from public.user_achievements ua
                                where ua.achievement_id = achievements.id and ua.user_id = (select auth.uid()) and ua.unlocked_at is not null));

grant select on public.user_inventory, public.user_shards, public.loot_box_openings, public.user_pity to authenticated;
create policy inventory_own on public.user_inventory for select to authenticated using (user_id = (select auth.uid()));
create policy shards_own on public.user_shards for select to authenticated using (user_id = (select auth.uid()));
create policy openings_own on public.loot_box_openings for select to authenticated using (user_id = (select auth.uid()));
create policy pity_own on public.user_pity for select to authenticated using (user_id = (select auth.uid()));
-- Trophies are public: the profile's achievement wall shows them (§18).
grant select on public.user_achievements to anon, authenticated;
create policy user_achievements_read on public.user_achievements for select to anon, authenticated using (true);

-- ── Arena: owner reads their own record; the server writes ──────────────
grant select on public.casino_games, public.markets, public.market_candles, public.prediction_markets to anon, authenticated;
create policy games_read on public.casino_games for select to anon, authenticated using (true);
create policy markets_read on public.markets for select to anon, authenticated using (true);
create policy candles_read on public.market_candles for select to anon, authenticated using (true);
create policy pmarkets_read on public.prediction_markets for select to anon, authenticated using (true);

grant select on public.fairness_seeds, public.casino_bets, public.perp_positions, public.prediction_stakes to authenticated;
create policy seeds_own on public.fairness_seeds for select to authenticated using (user_id = (select auth.uid()));
create policy bets_own on public.casino_bets for select to authenticated using (user_id = (select auth.uid()));
create policy perps_own on public.perp_positions for select to authenticated using (user_id = (select auth.uid()));
create policy stakes_own on public.prediction_stakes for select to authenticated using (user_id = (select auth.uid()));
-- fairness_seed_secrets: no grants, no policies. The plaintext seed is
-- copied to fairness_seeds.revealed_server_seed only on rotation (§20.1).

-- ── Social ──────────────────────────────────────────────────────────────
grant select on public.follows to anon, authenticated;
grant insert, delete on public.follows to authenticated;
create policy follows_read on public.follows for select to anon, authenticated using (true);
create policy follows_insert on public.follows for insert to authenticated
  with check (follower_id = (select auth.uid()) and not public.is_blocked_between(follower_id, following_id));
create policy follows_delete on public.follows for delete to authenticated using (follower_id = (select auth.uid()));

grant select, insert, delete on public.blocks to authenticated;
create policy blocks_own on public.blocks for select to authenticated using (blocker_id = (select auth.uid()));
create policy blocks_insert on public.blocks for insert to authenticated with check (blocker_id = (select auth.uid()));
create policy blocks_delete on public.blocks for delete to authenticated using (blocker_id = (select auth.uid()));

grant select on public.posts to anon, authenticated;
grant insert (body, media, kind, visibility) on public.posts to authenticated;
grant update (body, visibility, deleted_at) on public.posts to authenticated;
create policy posts_read on public.posts for select to anon, authenticated using (
  author_id = (select auth.uid())
  or (deleted_at is null and moderation = 'approved'
      and not public.is_blocked_between(author_id, (select auth.uid()))
      and (visibility = 'public'
           or (visibility = 'followers' and exists (select 1 from public.follows f
                                                     where f.follower_id = (select auth.uid()) and f.following_id = author_id))))
);
create policy posts_insert on public.posts for insert to authenticated with check (author_id = (select auth.uid()));
create policy posts_update on public.posts for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));

grant select on public.post_likes to anon, authenticated;
grant insert, delete on public.post_likes to authenticated;
create policy likes_read on public.post_likes for select to anon, authenticated using (true);
create policy likes_insert on public.post_likes for insert to authenticated with check (user_id = (select auth.uid()));
create policy likes_delete on public.post_likes for delete to authenticated using (user_id = (select auth.uid()));

grant select on public.comments to anon, authenticated;
grant insert (post_id, parent_id, body) on public.comments to authenticated;
grant update (body, deleted_at) on public.comments to authenticated;
create policy comments_read on public.comments for select to anon, authenticated using (
  deleted_at is null and exists (select 1 from public.posts p where p.id = post_id)
);
create policy comments_insert on public.comments for insert to authenticated with check (author_id = (select auth.uid()));
create policy comments_update on public.comments for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));

grant select on public.guilds, public.guild_members to anon, authenticated;
create policy guilds_read on public.guilds for select to anon, authenticated using (true);
create policy guild_members_read on public.guild_members for select to anon, authenticated using (true);
grant select, insert, delete on public.guild_join_requests to authenticated;
create policy join_requests_own on public.guild_join_requests for select to authenticated using (
  user_id = (select auth.uid())
  or exists (select 1 from public.guild_members m where m.guild_id = guild_join_requests.guild_id
              and m.user_id = (select auth.uid()) and m.role in ('owner', 'officer'))
);
create policy join_requests_insert on public.guild_join_requests for insert to authenticated with check (user_id = (select auth.uid()));
create policy join_requests_delete on public.guild_join_requests for delete to authenticated using (user_id = (select auth.uid()));

grant select on public.conversations, public.conversation_members, public.messages to authenticated;
grant update (last_read_at, muted, pinned) on public.conversation_members to authenticated;
grant insert (conversation_id, body, media, reply_to) on public.messages to authenticated;
grant update (body, edited_at, deleted_at) on public.messages to authenticated;
create policy conversations_member on public.conversations for select to authenticated using (public.is_conversation_member(id));
create policy members_read on public.conversation_members for select to authenticated using (public.is_conversation_member(conversation_id));
create policy members_update_own on public.conversation_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy messages_read on public.messages for select to authenticated using (
  public.is_conversation_member(conversation_id) and not public.is_blocked_between(sender_id, (select auth.uid()))
);
create policy messages_insert on public.messages for insert to authenticated
  with check (sender_id = (select auth.uid()) and public.is_conversation_member(conversation_id));
create policy messages_update on public.messages for update to authenticated
  using (sender_id = (select auth.uid())) with check (sender_id = (select auth.uid()));

grant select, insert on public.reports to authenticated;
grant update (status, handled_by) on public.reports to authenticated;
create policy reports_insert on public.reports for insert to authenticated with check (reporter_id = (select auth.uid()));
create policy reports_read on public.reports for select to authenticated
  using (reporter_id = (select auth.uid()) or public.is_admin('support'));
create policy reports_handle on public.reports for update to authenticated
  using (public.is_admin('support')) with check (public.is_admin('support'));

-- ── Leaderboards, seasons, events ───────────────────────────────────────
grant select on public.leaderboard_seasons, public.leaderboard_entries, public.seasons, public.season_pass_tiers, public.world_events to anon, authenticated;
create policy lb_seasons_read on public.leaderboard_seasons for select to anon, authenticated using (true);
create policy lb_entries_read on public.leaderboard_entries for select to anon, authenticated using (true);
create policy seasons_read on public.seasons for select to anon, authenticated using (true);
create policy pass_tiers_read on public.season_pass_tiers for select to anon, authenticated using (true);
create policy events_read on public.world_events for select to anon, authenticated using (true);
grant select on public.user_season_pass to authenticated;
create policy pass_own on public.user_season_pass for select to authenticated using (user_id = (select auth.uid()));
-- The materialized view is only reachable through the leaderboard functions.
revoke all on public.weekly_scores from anon, authenticated;

-- ── AI: provider rows hold secret references — owners only ──────────────
grant select, insert, update, delete on public.ai_providers, public.ai_routes, public.ai_system_prompts to authenticated;
create policy providers_owner on public.ai_providers for all to authenticated using (public.is_admin('owner')) with check (public.is_admin('owner'));
create policy routes_owner on public.ai_routes for all to authenticated using (public.is_admin('owner')) with check (public.is_admin('owner'));
create policy prompts_owner on public.ai_system_prompts for all to authenticated using (public.is_admin('owner')) with check (public.is_admin('owner'));

-- Users can review and delete everything the agent keeps about them (§21.4).
grant select, insert, delete on public.agent_memories, public.agent_conversations, public.agent_messages to authenticated;
create policy memories_own on public.agent_memories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy agent_conv_own on public.agent_conversations for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy agent_msg_own on public.agent_messages for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ── Functions: revoke everything, grant deliberately ────────────────────
-- Postgres grants EXECUTE to PUBLIC by default, and Supabase also grants it
-- to anon/authenticated. Internal money-moving functions must never be
-- callable from a client.
revoke execute on all functions in schema public from public, anon, authenticated;
-- Future functions: drop the global PUBLIC default and Supabase's per-schema
-- defaults, so a new function is private until explicitly granted.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Used inside RLS policies, so the invoking role must be able to run them.
grant execute on function public.app_role(), public.is_admin(text), public.is_blocked_between(uuid, uuid),
                          public.is_conversation_member(uuid)
  to anon, authenticated;

-- Public read helpers.
grant execute on function public.check_username_available(text), public.resolve_referral_code(text),
                          public.public_impact_stats(), public.get_weekly_leaderboard(integer, integer),
                          public.tier_for_points(bigint), public.week_start(timestamptz)
  to anon, authenticated;

-- Signed-in actions; each checks auth.uid() itself.
grant execute on function public.get_my_profile(), public.complete_onboarding(text[], smallint, text),
                          public.ensure_today_tasks(), public.submit_task_proof(uuid, jsonb), public.start_task_timer(uuid),
                          public.self_assign_task(uuid), public.claim_daily_login(), public.buy_streak_freeze(),
                          public.change_username(text), public.equip_item(text, uuid), public.get_my_weekly_window(),
                          public.admin_review_task(uuid, boolean, text), public.admin_adjust_spark(uuid, bigint, text, text)
  to authenticated;

-- The optional auth hook runs as supabase_auth_admin.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin';
    execute 'grant usage on schema public to supabase_auth_admin';
  end if;
end $$;
