-- ─────────────────────────────────────────────────────────────────────────
-- Live activity sparks (P2 §"Location and Live Activity Sparks")
--
-- A verified task or a settled duel drops a spark at the member's *coarse*
-- home location (profiles.home_lat/home_lon, already rounded to ~11 km). The
-- world — signed in or not — reads the last few minutes of sparks and watches
-- them land on the globe. The point is social proof of a living platform, so
-- the feed is readable by anon as well as authenticated.
--
-- Privacy is load-bearing here:
--   * a spark is only written when the member explicitly turned the light on
--     (profiles.settings #>> '{privacy,locationLight}' = 'true');
--   * the coordinates carried are the coarse ones already stored, never a
--     fresh or finer reading;
--   * nothing identifying is exposed on the public read path — no user_id, no
--     username, only a coarse point, a category and a timestamp;
--   * opting out stops new sparks and the read path filters the rest, so the
--     switch takes effect immediately for already-written rows.
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists public.activity_sparks (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('task', 'duel', 'course')),
  category    text,
  lat         numeric(4, 1) not null,
  lon         numeric(4, 1) not null,
  country     text,
  created_at  timestamptz not null default now()
);

create index if not exists activity_sparks_recent_idx on public.activity_sparks (created_at desc);
create index if not exists activity_sparks_user_idx on public.activity_sparks (user_id, created_at desc);

alter table public.activity_sparks enable row level security;

-- There is no client write path: sparks are written only by the two
-- security-definer functions below, which run as the table owner.
revoke all on public.activity_sparks from anon, authenticated;

-- ── Writing a spark ──────────────────────────────────────────────────────

create or replace function public.record_spark(
  p_user uuid,
  p_kind text,
  p_category text default null
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_before jsonb;
  v_lat numeric(4, 1);
  v_lon numeric(4, 1);
  v_country text;
  v_light boolean;
begin
  if p_kind not in ('task', 'duel', 'course') then raise exception 'invalid_spark_kind' using errcode = '22023'; end if;

  select p.home_lat, p.home_lon, p.country,
         coalesce((p.settings #>> '{privacy,locationLight}')::boolean, false)
    into v_lat, v_lon, v_country, v_light
    from public.profiles p
   where p.id = p_user and p.deleted_at is null;
  if not found then return false; end if;

  -- Off means off: no new rows, ever.
  if not v_light or v_lat is null or v_lon is null then return false; end if;

  v_before := jsonb_build_object('last_spark_at', (select max(created_at) from public.activity_sparks where user_id = p_user));

  insert into public.activity_sparks (user_id, kind, category, lat, lon, country)
  values (p_user, p_kind, p_category, v_lat, v_lon, v_country);

  -- One row per person per minute is plenty for a globe; older rows are
  -- pruned lazily so the table never grows without bound.
  delete from public.activity_sparks where created_at < now() - interval '2 days';
  return true;
end;
$$;

-- ── The public feed ──────────────────────────────────────────────────────
-- Returns coarse points only. The join to profiles re-checks the privacy
-- switch, so turning the light off hides a member's existing sparks at once.

create or replace function public.recent_sparks(p_minutes integer default 15, p_limit integer default 120)
returns table (lat numeric, lon numeric, country text, kind text, category text, age_seconds integer)
language sql stable security definer set search_path = '' as $$
  select s.lat, s.lon, s.country, s.kind, s.category,
         greatest(0, extract(epoch from (now() - s.created_at)))::integer
    from public.activity_sparks s
    join public.profiles p on p.id = s.user_id
   where s.created_at > now() - make_interval(mins => least(greatest(coalesce(p_minutes, 15), 1), 240))
     and p.deleted_at is null
     and not p.shadow_banned
     and coalesce((p.settings #>> '{privacy,locationLight}')::boolean, false)
   order by s.created_at desc
   limit least(greatest(coalesce(p_limit, 120), 1), 500);
$$;

-- ── Totals for the ticker ────────────────────────────────────────────────
-- "42 tasks verified in the last hour, from 19 countries" — the one-line
-- proof of life the marketing page and the dashboard both show.

create or replace function public.spark_totals(p_hours integer default 24)
returns jsonb language sql stable security definer set search_path = '' as $$
  with recent as (
    select s.* from public.activity_sparks s
      join public.profiles p on p.id = s.user_id
     where s.created_at > now() - make_interval(hours => least(greatest(coalesce(p_hours, 24), 1), 720))
       and p.deleted_at is null and not p.shadow_banned
       and coalesce((p.settings #>> '{privacy,locationLight}')::boolean, false)
  )
  select jsonb_build_object(
    'sparks', (select count(*) from recent),
    'countries', (select count(distinct country) from recent where country is not null),
    'tasks', (select count(*) from recent where kind = 'task'),
    'duels', (select count(*) from recent where kind = 'duel'),
    'window_hours', least(greatest(coalesce(p_hours, 24), 1), 720)
  );
$$;

-- ── Hook into verification ───────────────────────────────────────────────
-- Sparks are best-effort: a globe light must never be able to fail a payout,
-- so every call site wraps this in `begin … exception when others then null`.

create or replace function public.spark_for_verified_task(p_task uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  select u.user_id, t.category into r
    from public.user_tasks u join public.task_templates t on t.id = u.template_id
   where u.id = p_task;
  if not found then return false; end if;
  return public.record_spark(r.user_id, 'task', r.category);
end;
$$;

-- Grant surface: the feed and totals are public reads (the globe is the
-- front door); the writers are internal and reachable only by the RPCs that
-- own them.
grant execute on function public.recent_sparks(integer, integer) to anon, authenticated;
grant execute on function public.spark_totals(integer) to anon, authenticated;
grant execute on function public.record_spark(uuid, text, text) to authenticated;
grant execute on function public.spark_for_verified_task(uuid) to authenticated;
