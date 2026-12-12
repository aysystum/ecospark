-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 12120010 · message attachments and stickers
--
-- A message now carries one attachment beside its words: an image, a short
-- video, a document, or a curated GIF/sticker. Uploads live in the public
-- media bucket under the sender's own attachments/<uid>/ folder and the row
-- stores only the path, a display name and the stored byte size. Stickers
-- arrive as the URL the admin-curated picker hands out.
--
-- send_message() stays the single write path, so blocks, the request gate
-- and the tier-scaled rate limits keep holding for attachment-only
-- messages too. Every new column is nullable and every new parameter has a
-- null default, so existing rows and existing callers keep working.
-- ════════════════════════════════════════════════════════════════════════

-- ── Columns ─────────────────────────────────────────────────────────────
alter table public.messages
  add column if not exists attachment_url  text,
  add column if not exists attachment_type text,
  add column if not exists attachment_name text,
  add column if not exists attachment_size integer;

alter table public.messages drop constraint if exists messages_attachment_type_check;
alter table public.messages
  add constraint messages_attachment_type_check
  check (attachment_type is null or attachment_type in ('image', 'video', 'file', 'gif'));

alter table public.messages drop constraint if exists messages_attachment_size_check;
alter table public.messages
  add constraint messages_attachment_size_check
  check (attachment_size is null or attachment_size between 0 and 26214400);

comment on column public.messages.attachment_url is
  'Storage path (attachments/<uid>/…) for uploads, or an https / /gifs/ URL for a curated sticker.';
comment on column public.messages.attachment_type is
  'image | video | file | gif; null on text-only messages.';

-- ── message_json: attachments ride with the row ─────────────────────────
-- Deleted messages hide their attachment exactly as they hide their words,
-- and a reply preview carries the type so "Photo" never reads as deleted.
create or replace function public.message_json(p_id uuid, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'conversation_id', m.conversation_id, 'sender', public.social_person(m.sender_id),
    'body', case when m.deleted_at is null then m.body end,
    'attachment_url', case when m.deleted_at is null then m.attachment_url end,
    'attachment_type', case when m.deleted_at is null then m.attachment_type end,
    'attachment_name', case when m.deleted_at is null then m.attachment_name end,
    'attachment_size', case when m.deleted_at is null then m.attachment_size end,
    'created_at', m.created_at, 'edited_at', m.edited_at, 'deleted_at', m.deleted_at,
    'reactions', case when m.deleted_at is null then m.reactions else '{}'::jsonb end,
    'reply_to', (select jsonb_build_object(
                   'id', r.id,
                   'sender_name', coalesce(nullif(trim(rp.display_name), ''), rp.username::text),
                   'body', case when r.deleted_at is null and (r.sender_id = p_viewer or not public.is_blocked_between(r.sender_id, p_viewer))
                                then left(r.body, 160) end,
                   'attachment_type', case when r.deleted_at is null then r.attachment_type end,
                   'deleted', r.deleted_at is not null)
                   from public.messages r join public.profiles rp on rp.id = r.sender_id where r.id = m.reply_to))
    from public.messages m where m.id = p_id;
$$;

-- ── send_message: one attachment beside the words ───────────────────────
-- Replaces the (uuid, text, uuid) signature: with defaults supplied, the
-- old three-argument call keeps working, and the attachment is optional.
-- A message needs words OR an attachment — never neither. Uploads must sit
-- in the sender's own folder; stickers may be https or /gifs/ assets.
drop function if exists public.send_message(uuid, text, uuid);

create or replace function public.send_message(
  p_conversation uuid,
  p_body text,
  p_reply_to uuid default null,
  p_attachment_url text default null,
  p_attachment_type text default null,
  p_attachment_name text default null,
  p_attachment_size integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
  c public.conversations;
  v_member boolean;
  v_body text := btrim(coalesce(p_body, ''));
  v_att_url text := nullif(btrim(coalesce(p_attachment_url, '')), '');
  v_att_type text := nullif(btrim(coalesce(p_attachment_type, '')), '');
  v_att_name text := nullif(btrim(coalesce(p_attachment_name, '')), '');
  v_other uuid;
  v_other_request boolean;
  v_members integer;
  v_minute integer;
  v_day integer;
  v_sent integer;
  v_id uuid;
begin
  if char_length(v_body) < 1 and v_att_url is null then raise exception 'message_empty' using errcode = '22023'; end if;
  if char_length(v_body) > 4000 then raise exception 'message_too_long' using errcode = '22023'; end if;
  if regexp_replace(v_body, E'[\\n\\r\\t]', '', 'g') ~ '[[:cntrl:]]' then raise exception 'invalid_characters' using errcode = '22023'; end if;

  -- Attachment shape: a known type, a URL that points where it claims, and
  -- a name/size inside the composer's own caps. A missing type is a file.
  if v_att_url is not null then
    if char_length(v_att_url) > 500 then raise exception 'invalid_attachment' using errcode = '22023'; end if;
    if v_att_type is null then v_att_type := 'file'; end if;
    if v_att_type not in ('image', 'video', 'file', 'gif') then
      raise exception 'invalid_attachment' using errcode = '22023';
    end if;
    if v_att_type = 'gif' then
      if v_att_url !~ '^(https?://|/gifs/)'
         and v_att_url not like 'attachments/' || me.id::text || '/%' then
        raise exception 'invalid_attachment' using errcode = '22023';
      end if;
    elsif v_att_url not like 'attachments/' || me.id::text || '/%' then
      raise exception 'invalid_attachment' using errcode = '22023';
    end if;
    if p_attachment_size is not null and p_attachment_size not between 0 and 26214400 then
      raise exception 'invalid_attachment' using errcode = '22023';
    end if;
    v_att_name := left(coalesce(v_att_name, 'Attachment'), 160);
  else
    v_att_type := null;
    v_att_name := null;
  end if;

  select * into c from public.conversations where id = p_conversation;
  v_member := exists (select 1 from public.conversation_members where conversation_id = p_conversation and user_id = me.id);
  if c.id is null or not v_member then raise exception 'conversation_not_found' using errcode = 'P0002'; end if;

  if c.kind = 'dm' then
    select count(*) into v_members from public.conversation_members where conversation_id = p_conversation;
    select user_id, is_request into v_other, v_other_request
      from public.conversation_members where conversation_id = p_conversation and user_id <> me.id limit 1;
    if v_other is null or v_members < 2 then raise exception 'conversation_closed' using errcode = 'P0001'; end if;
    if public.is_blocked_between(me.id, v_other) then raise exception 'blocked' using errcode = 'P0001'; end if;
    -- Until a request is accepted, a stranger gets three messages.
    if v_other_request then
      select count(*) into v_sent from public.messages where conversation_id = p_conversation and sender_id = me.id;
      if v_sent >= 3 then raise exception 'request_pending' using errcode = 'P0001'; end if;
    end if;
  elsif c.kind = 'guild' and not exists (select 1 from public.guild_members where guild_id = c.guild_id and user_id = me.id) then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;

  if p_reply_to is not null and not exists (select 1 from public.messages where id = p_reply_to and conversation_id = p_conversation) then
    raise exception 'reply_not_found' using errcode = 'P0002';
  end if;

  select count(*) filter (where created_at > now() - interval '1 minute'), count(*)
    into v_minute, v_day
    from public.messages where sender_id = me.id and created_at > now() - interval '1 day';
  if v_minute >= public.social_limit('message_minute', me.tier) or v_day >= public.social_limit('message_day', me.tier) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.messages
    (conversation_id, sender_id, body, reply_to, attachment_url, attachment_type, attachment_name, attachment_size)
  values
    (p_conversation, me.id, nullif(v_body, ''), p_reply_to, v_att_url, v_att_type, v_att_name, p_attachment_size)
  returning id into v_id;
  -- Writing back accepts a request.
  update public.conversation_members set last_read_at = now(), is_request = false
   where conversation_id = p_conversation and user_id = me.id;
  return public.message_json(v_id, me.id);
end;
$$;

-- ── delete_message: a deleted message hides its attachment too ─────────
create or replace function public.delete_message(p_message uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public.social_actor();
begin
  update public.messages
     set deleted_at = now(), body = null, media = '[]'::jsonb, reactions = '{}'::jsonb,
         attachment_url = null, attachment_type = null, attachment_name = null, attachment_size = null
   where id = p_message and sender_id = me.id and deleted_at is null;
  if not found then raise exception 'message_not_found' using errcode = 'P0002'; end if;
end;
$$;

-- ── Inbox previews: name the attachment, never "deleted" ────────────────
-- Re-created in full so last_message can carry attachment_type; an
-- attachment-only message otherwise reads as a deleted one in the rail.
create or replace function public.get_my_conversations()
returns jsonb language sql stable security definer set search_path = '' as $$
  with mine as (
    select cm.conversation_id, cm.pinned, cm.muted, cm.is_request, cm.last_read_at, c.kind, c.title, c.guild_id, c.created_at
      from public.conversation_members cm
      join public.conversations c on c.id = cm.conversation_id
     where cm.user_id = auth.uid()
  ), enriched as (
    select m.*,
           (select o.user_id from public.conversation_members o
             where o.conversation_id = m.conversation_id and o.user_id <> auth.uid() order by o.joined_at limit 1) as peer_id,
           (select count(*) from public.conversation_members o where o.conversation_id = m.conversation_id) as member_count,
           (select lm from public.messages lm
             where lm.conversation_id = m.conversation_id
               and (lm.sender_id = auth.uid() or not public.is_blocked_between(lm.sender_id, auth.uid()))
             order by lm.created_at desc limit 1) as last_msg,
           (select count(*) from public.messages um
             where um.conversation_id = m.conversation_id and um.sender_id <> auth.uid() and um.deleted_at is null
               and um.created_at > coalesce(m.last_read_at, '-infinity'::timestamptz)
               and not public.is_blocked_between(um.sender_id, auth.uid())) as unread
      from mine m
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.conversation_id, 'kind', e.kind, 'title', e.title,
           'pinned', e.pinned, 'muted', e.muted, 'is_request', e.is_request,
           'last_read_at', e.last_read_at, 'member_count', e.member_count, 'unread', e.unread, 'created_at', e.created_at,
           'peer', case when e.kind = 'dm' and e.peer_id is not null then public.social_person(e.peer_id) end,
           'grove', case when e.kind = 'guild' then (select jsonb_build_object('slug', g.slug, 'name', g.name, 'crest', g.crest)
                                                       from public.guilds g where g.id = e.guild_id) end,
           'last_message', case when (e.last_msg).id is not null then jsonb_build_object(
               'body', case when (e.last_msg).deleted_at is null then left((e.last_msg).body, 160) end,
               'attachment_type', case when (e.last_msg).deleted_at is null then (e.last_msg).attachment_type end,
               'sender_id', (e.last_msg).sender_id,
               'sender_name', (select coalesce(nullif(trim(p.display_name), ''), p.username::text) from public.profiles p where p.id = (e.last_msg).sender_id),
               'created_at', (e.last_msg).created_at,
               'deleted', (e.last_msg).deleted_at is not null) end)
         order by e.pinned desc, coalesce((e.last_msg).created_at, e.created_at) desc), '[]'::jsonb)
    from enriched e
   where not (e.kind = 'dm' and e.peer_id is not null and public.is_blocked_between(e.peer_id, auth.uid()));
$$;

-- ── Grants ──────────────────────────────────────────────────────────────
-- 1000 removed default EXECUTE; mirror 1700's explicit revoke + grant so
-- the new signature is callable by signed-in members and nobody else.
revoke all on function public.send_message(uuid, text, uuid, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.send_message(uuid, text, uuid, text, text, text, integer)
  to authenticated;
