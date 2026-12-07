-- 001_initial_schema.sql
-- Core tables for Adei's TalkText multi-phone captioning rooms.
-- One-phone mode does not use these tables.

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check (code ~ '^[0-9]{6}$'),
  reader_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  ended_at timestamptz null
);

create index if not exists idx_rooms_reader_id on public.rooms(reader_id);
create index if not exists idx_rooms_code on public.rooms(code);

create table if not exists public.members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  status text not null default 'pending' check (status in ('pending', 'approved', 'removed')),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index if not exists idx_members_user_id on public.members(user_id);
create index if not exists idx_members_room_status on public.members(room_id, status);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  text text not null check (char_length(btrim(text)) between 1 and 1000),
  lang text not null default 'en' check (char_length(lang) between 2 and 16),
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_room_id_id on public.messages(room_id, id);

-- Internal rate-limiting log for failed join_room attempts (no client policies).
create table if not exists public.join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  attempted_at timestamptz not null default now(),
  success boolean not null default false
);

create index if not exists idx_join_attempts_user_time
  on public.join_attempts(user_id, attempted_at desc);

-- Enable Postgres Changes Realtime on members and messages
alter publication supabase_realtime add table public.members;
alter publication supabase_realtime add table public.messages;
