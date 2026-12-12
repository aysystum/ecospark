-- ─────────────────────────────────────────────────────────────────────────
-- Admin-curated GIF packs (§"Allow admins to add custom GIF packs that users
-- can access in Messages").
--
-- A pack is a named, orderable collection of animated stickers. The console
-- owns them — create, rename, retire, add or remove a sticker — and every
-- signed-in member reads the live set from the message composer's picker.
--
-- Storage: the public `gifs` bucket. Objects are written by the console with
-- the service-role client (admin-gated action), which keeps the client's
-- write surface at zero while still letting anonymous readers render a
-- sticker that was already placed in a public post.
-- ─────────────────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gifs', 'gifs', true, 6291456, array['image/gif', 'image/webp', 'image/png'])
on conflict (id) do nothing;

drop policy if exists gifs_read on storage.objects;
create policy gifs_read on storage.objects
  for select to anon, authenticated using (bucket_id = 'gifs');

-- ── Packs ────────────────────────────────────────────────────────────────

create table if not exists public.gif_packs (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null,
  description text,
  /** 0 renders everywhere; higher numbers sink to the bottom of the picker. */
  position    integer not null default 100,
  /** A retired pack keeps its stickers in old messages but leaves the picker. */
  active      boolean not null default true,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.gif_stickers (
  id         uuid primary key default gen_random_uuid(),
  pack_id    uuid not null references public.gif_packs(id) on delete cascade,
  label      text not null,
  url        text not null,
  /** Search keywords, space-separated, so the picker can filter. */
  tags       text not null default '',
  position   integer not null default 100,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists gif_stickers_pack_idx on public.gif_stickers (pack_id, position);

alter table public.gif_packs enable row level security;
alter table public.gif_stickers enable row level security;

grant select on public.gif_packs, public.gif_stickers to authenticated;

drop policy if exists gif_packs_read on public.gif_packs;
create policy gif_packs_read on public.gif_packs
  for select to authenticated using (active or public.is_admin('moderator'));

drop policy if exists gif_stickers_read on public.gif_stickers;
create policy gif_stickers_read on public.gif_stickers
  for select to authenticated using (
    active and exists (select 1 from public.gif_packs p where p.id = pack_id and p.active)
    or public.is_admin('moderator')
  );

-- ── Console writes ───────────────────────────────────────────────────────
-- Every mutation is a security-definer RPC gated at moderator level and
-- audit-logged, matching every other console action in this codebase.

create or replace function public.admin_upsert_gif_pack(
  p_id uuid,
  p_slug text,
  p_name text,
  p_description text default null,
  p_position integer default 100,
  p_active boolean default true
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_before jsonb;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_name is null or char_length(btrim(p_name)) < 2 then raise exception 'name_required' using errcode = '22023'; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,40}$' then raise exception 'invalid_slug' using errcode = '22023'; end if;

  if p_id is null then
    insert into public.gif_packs (slug, name, description, position, active, created_by)
    values (p_slug, btrim(p_name), p_description, coalesce(p_position, 100), coalesce(p_active, true), auth.uid())
    returning id into v_id;
  else
    select to_jsonb(g) into v_before from public.gif_packs g where g.id = p_id;
    if v_before is null then raise exception 'pack_not_found' using errcode = 'P0002'; end if;
    update public.gif_packs
       set slug = p_slug, name = btrim(p_name), description = p_description,
           position = coalesce(p_position, position), active = coalesce(p_active, active),
           updated_at = now()
     where id = p_id
     returning id into v_id;
  end if;

  perform public.admin_audit(
    case when p_id is null then 'gif_pack.create' else 'gif_pack.update' end,
    'gif_pack', v_id::text, v_before,
    jsonb_build_object('slug', p_slug, 'name', p_name, 'active', p_active));
  return v_id;
end;
$$;

create or replace function public.admin_delete_gif_pack(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_before jsonb;
begin
  if not public.is_admin('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  select to_jsonb(g) into v_before from public.gif_packs g where g.id = p_id;
  if v_before is null then raise exception 'pack_not_found' using errcode = 'P0002'; end if;
  delete from public.gif_packs where id = p_id;
  perform public.admin_audit('gif_pack.delete', 'gif_pack', p_id::text, v_before, null);
  return true;
end;
$$;

create or replace function public.admin_upsert_gif_sticker(
  p_id uuid,
  p_pack uuid,
  p_label text,
  p_url text,
  p_tags text default '',
  p_position integer default 100
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_before jsonb;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_pack is null or not exists (select 1 from public.gif_packs where id = p_pack) then
    raise exception 'pack_not_found' using errcode = 'P0002';
  end if;
  if p_label is null or char_length(btrim(p_label)) < 1 then raise exception 'label_required' using errcode = '22023'; end if;
  if p_url is null or p_url !~ '^https?://' then raise exception 'invalid_url' using errcode = '22023'; end if;

  if p_id is null then
    insert into public.gif_stickers (pack_id, label, url, tags, position)
    values (p_pack, btrim(p_label), p_url, coalesce(p_tags, ''), coalesce(p_position, 100))
    returning id into v_id;
  else
    select to_jsonb(s) into v_before from public.gif_stickers s where s.id = p_id;
    if v_before is null then raise exception 'sticker_not_found' using errcode = 'P0002'; end if;
    update public.gif_stickers
       set pack_id = p_pack, label = btrim(p_label), url = p_url,
           tags = coalesce(p_tags, ''), position = coalesce(p_position, position)
     where id = p_id
     returning id into v_id;
  end if;

  perform public.admin_audit(
    case when p_id is null then 'gif_sticker.create' else 'gif_sticker.update' end,
    'gif_sticker', v_id::text, v_before,
    jsonb_build_object('pack_id', p_pack, 'label', p_label, 'url', p_url));
  return v_id;
end;
$$;

create or replace function public.admin_delete_gif_sticker(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_before jsonb;
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  select to_jsonb(s) into v_before from public.gif_stickers s where s.id = p_id;
  if v_before is null then raise exception 'sticker_not_found' using errcode = 'P0002'; end if;
  delete from public.gif_stickers where id = p_id;
  perform public.admin_audit('gif_sticker.delete', 'gif_sticker', p_id::text, v_before, null);
  return true;
end;
$$;

-- ── The picker's read ────────────────────────────────────────────────────

create or replace function public.gif_catalog()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(pack order by (pack->>'position')::int, pack->>'name'), '[]'::jsonb)
    from (
      select jsonb_build_object(
               'id', p.id, 'slug', p.slug, 'name', p.name, 'description', p.description,
               'position', p.position,
               'stickers', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', s.id, 'label', s.label, 'url', s.url, 'tags', s.tags, 'position', s.position
                        ) order by s.position, s.label)
                   from public.gif_stickers s where s.pack_id = p.id and s.active
               ), '[]'::jsonb)
             ) as pack
        from public.gif_packs p
       where p.active
    ) packs;
$$;

grant execute on function public.gif_catalog() to authenticated;
grant execute on function public.admin_upsert_gif_pack(uuid, text, text, text, integer, boolean) to authenticated;
grant execute on function public.admin_delete_gif_pack(uuid) to authenticated;
grant execute on function public.admin_upsert_gif_sticker(uuid, uuid, text, text, text, integer) to authenticated;
grant execute on function public.admin_delete_gif_sticker(uuid) to authenticated;

-- ── The starter pack ─────────────────────────────────────────────────────
-- Ship one so the picker is never empty on day one. Idempotent by slug, and
-- only inserted when the table is genuinely bare.

insert into public.gif_packs (slug, name, description, position, active)
select 'ecospark-essentials', 'EcoSpark Essentials', 'The starter reactions every member can send.', 10, true
where not exists (select 1 from public.gif_packs);
