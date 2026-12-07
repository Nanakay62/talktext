-- 002_rls_and_functions.sql
-- Row Level Security policies and security-definer join_room RPC.

alter table public.rooms enable row level security;
alter table public.members enable row level security;
alter table public.messages enable row level security;
alter table public.join_attempts enable row level security;

-- Helper functions (SECURITY DEFINER prevents infinite RLS recursion between rooms and members)
create or replace function public.is_room_reader(p_room_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.rooms r
    where r.id = p_room_id
      and r.reader_id = p_uid
  );
$$;

create or replace function public.is_approved_room_member(p_room_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.members m
    join public.rooms r on r.id = m.room_id
    where m.room_id = p_room_id
      and m.user_id = p_uid
      and m.status = 'approved'
      and r.ended_at is null
      and r.created_at > now() - interval '12 hours'
  );
$$;

create or replace function public.can_access_room(p_room_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.rooms r
    where r.id = p_room_id
      and r.ended_at is null
      and r.created_at > now() - interval '12 hours'
      and (
        r.reader_id = p_uid
        or exists (
          select 1
          from public.members m
          where m.room_id = r.id
            and m.user_id = p_uid
            and m.status = 'approved'
        )
      )
  );
$$;

revoke all on function public.is_room_reader(uuid, uuid) from public;
revoke all on function public.is_approved_room_member(uuid, uuid) from public;
revoke all on function public.can_access_room(uuid, uuid) from public;
grant execute on function public.is_room_reader(uuid, uuid) to authenticated;
grant execute on function public.is_approved_room_member(uuid, uuid) to authenticated;
grant execute on function public.can_access_room(uuid, uuid) to authenticated;

-- ROOMS policies
create policy "rooms_select_reader_or_approved"
on public.rooms
for select
to authenticated
using (
  reader_id = auth.uid()
  or public.is_approved_room_member(id, auth.uid())
);

create policy "rooms_insert_reader_only"
on public.rooms
for insert
to authenticated
with check (reader_id = auth.uid());

create policy "rooms_update_reader_only"
on public.rooms
for update
to authenticated
using (reader_id = auth.uid())
with check (reader_id = auth.uid());

create policy "rooms_delete_reader_only"
on public.rooms
for delete
to authenticated
using (reader_id = auth.uid());

-- MEMBERS policies
-- A user can read their own membership row (to observe pending -> approved/removed),
-- the reader can read all members in their room, and approved members can read other approved members.
create policy "members_select"
on public.members
for select
to authenticated
using (
  user_id = auth.uid()
  or public.is_room_reader(room_id, auth.uid())
  or (status = 'approved' and public.is_approved_room_member(room_id, auth.uid()))
);

-- No direct client INSERT on members: speakers must use join_room(code, name).
-- Only the reader can approve or remove members; members cannot change their own status.
create policy "members_update_reader_only"
on public.members
for update
to authenticated
using (public.is_room_reader(room_id, auth.uid()))
with check (public.is_room_reader(room_id, auth.uid()));

create policy "members_delete_reader_only"
on public.members
for delete
to authenticated
using (public.is_room_reader(room_id, auth.uid()));

-- MESSAGES policies
create policy "messages_select_room_participants"
on public.messages
for select
to authenticated
using (public.can_access_room(room_id, auth.uid()));

create policy "messages_insert_room_participants"
on public.messages
for insert
to authenticated
with check (
  sender_id = auth.uid()
  and public.can_access_room(room_id, auth.uid())
);

-- Security-definer join function with rate limiting & room checks
create or replace function public.join_room(p_code text, p_name text)
returns table (room_id uuid, status text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  v_clean_name text := btrim(coalesce(p_name, ''));
  v_recent_failures int;
  v_room public.rooms%rowtype;
  v_existing public.members%rowtype;
  v_speaker_count int;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if char_length(v_clean_name) < 1 or char_length(v_clean_name) > 40 then
    raise exception 'Display name must be between 1 and 40 characters' using errcode = '22023';
  end if;

  -- Limit repeated wrong codes: max 5 failed attempts in 10 minutes per user
  select count(*) into v_recent_failures
  from public.join_attempts
  where user_id = v_uid
    and success = false
    and attempted_at > now() - interval '10 minutes';

  if v_recent_failures >= 5 then
    raise exception 'Too many incorrect codes. Please wait 10 minutes and try again.' using errcode = 'P0001';
  end if;

  if v_clean_code !~ '^[0-9]{6}$' then
    insert into public.join_attempts(user_id, success) values (v_uid, false);
    raise exception 'Please enter a valid 6-digit code' using errcode = '22023';
  end if;

  -- Lock the room row to avoid race conditions on the 8-speaker limit
  select * into v_room
  from public.rooms r
  where r.code = v_clean_code
    and r.ended_at is null
    and r.created_at > now() - interval '12 hours'
  for update;

  if not found then
    insert into public.join_attempts(user_id, success) values (v_uid, false);
    raise exception 'Room not found or expired' using errcode = 'P0002';
  end if;

  if v_room.reader_id = v_uid then
    raise exception 'You are already the reader for this room' using errcode = 'P0001';
  end if;

  select * into v_existing
  from public.members m
  where m.room_id = v_room.id
    and m.user_id = v_uid;

  if found then
    if v_existing.status = 'removed' then
      raise exception 'You have been removed from this room' using errcode = '42501';
    end if;
    if v_existing.status = 'pending' then
      update public.members
      set display_name = v_clean_name
      where public.members.room_id = v_room.id
        and public.members.user_id = v_uid;
    end if;
    insert into public.join_attempts(user_id, success) values (v_uid, true);
    return query select v_room.id, v_existing.status;
    return;
  end if;

  -- Fewer than 8 speakers (pending + approved)
  select count(*) into v_speaker_count
  from public.members m
  where m.room_id = v_room.id
    and m.status in ('pending', 'approved');

  if v_speaker_count >= 8 then
    raise exception 'This room already has the maximum of 8 speakers' using errcode = 'P0001';
  end if;

  insert into public.members(room_id, user_id, display_name, status)
  values (v_room.id, v_uid, v_clean_name, 'pending');

  insert into public.join_attempts(user_id, success) values (v_uid, true);

  delete from public.join_attempts
  where attempted_at < now() - interval '24 hours';

  return query select v_room.id, 'pending'::text;
end;
$$;

revoke all on function public.join_room(text, text) from public;
grant execute on function public.join_room(text, text) to authenticated;
