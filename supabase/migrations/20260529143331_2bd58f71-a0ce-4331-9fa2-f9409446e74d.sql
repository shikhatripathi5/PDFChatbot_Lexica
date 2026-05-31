
-- Extensions
create extension if not exists vector;

-- Profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

grant select, insert, update, delete on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles for select to authenticated using (id = auth.uid());
create policy "profiles_insert_own" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "profiles_update_own" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Auto-create profile trigger
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Documents
create type public.document_status as enum ('pending', 'processing', 'ready', 'error');

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  filename text not null,
  size_bytes bigint not null default 0,
  storage_path text not null,
  status public.document_status not null default 'pending',
  error text,
  page_count int not null default 0,
  chunk_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index documents_user_id_idx on public.documents(user_id);

grant select, insert, update, delete on public.documents to authenticated;
grant all on public.documents to service_role;
alter table public.documents enable row level security;
create policy "documents_select_own" on public.documents for select to authenticated using (user_id = auth.uid());
create policy "documents_insert_own" on public.documents for insert to authenticated with check (user_id = auth.uid());
create policy "documents_update_own" on public.documents for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "documents_delete_own" on public.documents for delete to authenticated using (user_id = auth.uid());

-- Document chunks
create table public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  chunk_index int not null,
  page int,
  content text not null,
  embedding vector(1536),
  created_at timestamptz not null default now()
);
create index document_chunks_document_id_idx on public.document_chunks(document_id);
create index document_chunks_user_id_idx on public.document_chunks(user_id);
create index document_chunks_embedding_idx on public.document_chunks using hnsw (embedding vector_cosine_ops);

grant select, insert, update, delete on public.document_chunks to authenticated;
grant all on public.document_chunks to service_role;
alter table public.document_chunks enable row level security;
create policy "chunks_select_own" on public.document_chunks for select to authenticated using (user_id = auth.uid());
create policy "chunks_insert_own" on public.document_chunks for insert to authenticated with check (user_id = auth.uid());
create policy "chunks_delete_own" on public.document_chunks for delete to authenticated using (user_id = auth.uid());

-- Conversations
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid references public.documents(id) on delete set null,
  title text not null default 'New chat',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_user_id_idx on public.conversations(user_id);

grant select, insert, update, delete on public.conversations to authenticated;
grant all on public.conversations to service_role;
alter table public.conversations enable row level security;
create policy "conversations_select_own" on public.conversations for select to authenticated using (user_id = auth.uid());
create policy "conversations_insert_own" on public.conversations for insert to authenticated with check (user_id = auth.uid());
create policy "conversations_update_own" on public.conversations for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "conversations_delete_own" on public.conversations for delete to authenticated using (user_id = auth.uid());

-- Messages
create type public.message_role as enum ('user', 'assistant', 'system');

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.message_role not null,
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index messages_conversation_id_idx on public.messages(conversation_id);

grant select, insert, update, delete on public.messages to authenticated;
grant all on public.messages to service_role;
alter table public.messages enable row level security;
create policy "messages_select_own" on public.messages for select to authenticated using (user_id = auth.uid());
create policy "messages_insert_own" on public.messages for insert to authenticated with check (user_id = auth.uid());
create policy "messages_delete_own" on public.messages for delete to authenticated using (user_id = auth.uid());

-- Semantic search RPC, scoped to a user + document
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
security definer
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

revoke all on function public.match_document_chunks(vector, uuid, uuid, int) from public;
grant execute on function public.match_document_chunks(vector, uuid, uuid, int) to authenticated, service_role;

-- Storage bucket (private)
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;

-- Storage policies: users can only access files under their own user_id folder
create policy "docs_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "docs_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "docs_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'documents' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "docs_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and auth.uid()::text = (storage.foldername(name))[1]);
