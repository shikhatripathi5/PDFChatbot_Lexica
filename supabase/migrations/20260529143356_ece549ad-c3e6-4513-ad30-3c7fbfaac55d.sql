
create or replace function public.match_document_chunks(
  query_embedding vector(1536),
  match_document_id uuid,
  match_user_id uuid,
  match_count int default 6
)
returns table (
  id uuid,
  document_id uuid,
  chunk_index int,
  page int,
  content text,
  similarity float
)
language sql stable
security invoker
set search_path = public
as $$
  select
    c.id, c.document_id, c.chunk_index, c.page, c.content,
    1 - (c.embedding <=> query_embedding) as similarity
  from public.document_chunks c
  where c.user_id = match_user_id
    and c.document_id = match_document_id
    and c.embedding is not null
  order by c.embedding <=> query_embedding
  limit match_count;
$$;
