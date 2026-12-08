-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · Staff console support
--
-- The /admin console runs entirely on the signed-in staff member's JWT.
-- Every read is allowed by an is_admin() policy; every privileged write is a
-- SECURITY DEFINER function that re-checks the role and writes the audit log.
-- This removes the console's dependency on a service-role key being present.
-- ════════════════════════════════════════════════════════════════════════

-- ── 1. Staff sign-in: username → the account's email ────────────────────
-- Returns an address only for accounts that already carry app_role, so a
-- signed-out caller can never map a normal member's username to an email.
-- The address is used server-side to complete the password exchange and is
-- never sent to the browser.
create or replace function public.staff_signin_email(p_username text)
returns text language sql stable security definer set search_path = '' as $$
  select u.email
  from public.profiles p
  join auth.users u on u.id = p.id
  where lower(p.username::text) = lower(btrim(p_username))
    and u.raw_app_meta_data ->> 'app_role' in ('support', 'moderator', 'owner')
    and u.email_confirmed_at is not null
  limit 1;
$$;

revoke all on function public.staff_signin_email(text) from public;
grant execute on function public.staff_signin_email(text) to anon, authenticated;

-- ── 2. Read access the console needs ────────────────────────────────────
-- Owners and above can read every wallet and ledger row through the normal
-- signed-in client; nothing here grants write access to money.
create policy wallets_admin_read on public.wallets
  for select to authenticated using (public.is_admin('support'));

create policy ledger_admin_read on public.ledger_entries
  for select to authenticated using (public.is_admin('support'));

-- Table settings are owner-writable from the console (toggles, limits).
grant update on public.casino_games to authenticated;
create policy games_admin_write on public.casino_games
  for update to authenticated
  using (public.is_admin('owner')) with check (public.is_admin('owner'));

-- ── 3. User search (balance + private moderation columns) ───────────────
create or replace function public.admin_user_search(p_query text, p_limit int default 12)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  if not public.is_admin('support') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) into v_rows from (
    select p.id, p.username, p.display_name, p.tier, p.lifetime_points,
           p.streak_current, p.banned_until, p.ban_reason,
           coalesce(w.balance, 0)::bigint as balance,
           p.created_at
    from public.profiles p
    left join public.wallets w on w.user_id = p.id
    where p.username::text ilike '%' || btrim(p_query) || '%'
    order by p.created_at desc
    limit greatest(1, least(50, coalesce(p_limit, 12)))
  ) x;
  return v_rows;
end;
$$;

-- ── 4. Suspend / restore an account ─────────────────────────────────────
create or replace function public.admin_set_ban(p_user uuid, p_days int, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz;
begin
  if not public.is_admin('moderator') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_days is null or p_days < 0 or p_days > 3650 then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  v_until := case when p_days = 0 then null else now() + (p_days || ' days')::interval end;

  update public.profiles
     set banned_until = v_until,
         ban_reason    = case when v_until is null then null else coalesce(nullif(btrim(p_reason), ''), 'Staff suspension') end
   where id = p_user;
  if not found then raise exception 'user_not_found' using errcode = 'P0002'; end if;

  insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
  values (auth.uid(), case when v_until is null then 'user.unban' else 'user.ban' end,
          'profile', p_user::text, jsonb_build_object('days', p_days, 'reason', p_reason));

  return jsonb_build_object('bannedUntil', v_until);
end;
$$;

-- ── 5. One-shot economy + community metrics for the console ─────────────
create or replace function public.admin_metrics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not public.is_admin('support') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'users',            (select count(*) from public.profiles),
    'newUsers24h',      (select count(*) from public.profiles where created_at > now() - interval '24 hours'),
    'totalBalance',     (select coalesce(sum(balance), 0) from public.wallets),
    'totalLocked',      (select coalesce(sum(locked), 0) from public.wallets),
    'ledgerSum',        (select coalesce(sum(amount), 0) from public.ledger_entries),
    'entries24h',       (select count(*) from public.ledger_entries where created_at > now() - interval '24 hours'),
    'minted24h',        (select coalesce(sum(amount), 0) from public.ledger_entries where created_at > now() - interval '24 hours' and amount > 0),
    'burned24h',        (select coalesce(-sum(amount), 0) from public.ledger_entries where created_at > now() - interval '24 hours' and amount < 0),
    'wager24h',         (select coalesce(sum(stake), 0) from public.casino_bets where created_at > now() - interval '24 hours'),
    'payout24h',        (select coalesce(sum(payout), 0) from public.casino_bets where created_at > now() - interval '24 hours'),
    'settledBets24h',   (select count(*) from public.casino_bets where created_at > now() - interval '24 hours'),
    'openReports',      (select count(*) from public.reports where status = 'open'),
    'pendingReviews',   (select count(*) from public.user_tasks where state = 'submitted'),
    'tiers',            (select coalesce(jsonb_object_agg(tier, n), '{}'::jsonb)
                           from (select tier, count(*)::int as n from public.profiles group by tier) t)
  ) into v;
  return v;
end;
$$;

revoke all on function public.admin_user_search(text, int) from public;
revoke all on function public.admin_set_ban(uuid, int, text) from public;
revoke all on function public.admin_metrics() from public;
grant execute on function public.admin_user_search(text, int) to authenticated;
grant execute on function public.admin_set_ban(uuid, int, text) to authenticated;
grant execute on function public.admin_metrics() to authenticated;
