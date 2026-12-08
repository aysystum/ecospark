-- requires: vector
-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1200 · embeddings for duplicate detection and agent memory
-- Spec §11.5, §11.6, §21.1. Kept in its own migration so environments
-- without pgvector (local validation) can skip it cleanly.
-- ════════════════════════════════════════════════════════════════════════

create extension if not exists vector with schema extensions;

alter table public.task_templates add column embedding extensions.vector(1536);
alter table public.agent_memories add column embedding extensions.vector(1536);

create index task_templates_embedding_idx on public.task_templates
  using hnsw (embedding extensions.vector_cosine_ops);
create index agent_memories_embedding_idx on public.agent_memories
  using hnsw (embedding extensions.vector_cosine_ops);

-- Nearest existing templates for a candidate embedding (§11.5 steps 1–3):
-- > 0.92 similarity rejects, 0.85–0.92 flags for review.
create or replace function public.similar_templates(p_embedding extensions.vector, p_limit integer default 5)
returns table (id uuid, title text, similarity double precision)
language sql stable security definer set search_path = '' as $$
  select t.id, t.title, 1 - (t.embedding operator(extensions.<=>) p_embedding)
    from public.task_templates t
   where t.embedding is not null and t.status in ('active', 'draft')
   order by t.embedding operator(extensions.<=>) p_embedding
   limit greatest(p_limit, 1);
$$;

-- The admin duplicate scanner (§11.6, §22.3): all pairs above a threshold,
-- for clustering in the admin UI.
create or replace function public.duplicate_template_pairs(p_threshold double precision default 0.85)
returns table (a uuid, b uuid, similarity double precision)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select x.id, y.id, 1 - (x.embedding operator(extensions.<=>) y.embedding)
      from public.task_templates x
      join public.task_templates y on x.id < y.id
     where x.embedding is not null and y.embedding is not null
       and 1 - (x.embedding operator(extensions.<=>) y.embedding) >= p_threshold;
end;
$$;

revoke execute on function public.similar_templates(extensions.vector, integer) from public, anon, authenticated;
revoke execute on function public.duplicate_template_pairs(double precision) from public, anon;
grant execute on function public.duplicate_template_pairs(double precision) to authenticated;
