-- 004_turn_taking.sql
-- Atomic single-speaker turn-taking (floor control) for extra speaker phones.

alter table public.rooms
  add column if not exists active_speaker_id uuid null references auth.users(id) on delete set null,
  add column if not exists active_speaker_name text null,
  add column if not exists turn_started_at timestamptz null,
  add column if not exists turn_expires_at timestamptz null;

-- Publish rooms updates so reader and approved speakers receive live turn changes.
alter publication supabase_realtime add table public.rooms;

-- Clear active turn automatically if the current speaker is removed by the reader.
create or replace function public.clear_turn_on_member_removed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'removed' then
    update public.rooms
    set active_speaker_id = null,
        active_speaker_name = null,
        turn_started_at = null,
        turn_expires_at = null
    where id = new.room_id
      and active_speaker_id = new.user_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_clear_turn_on_member_removed on public.members;
create trigger trg_clear_turn_on_member_removed
after update on public.members
for each row
when (new.status = 'removed')
execute function public.clear_turn_on_member_removed();

-- Atomically grant the speaking turn to an approved member.
create or replace function public.claim_turn(p_room_id uuid)
returns table (
  granted boolean,
  active_speaker_id uuid,
  active_speaker_name text,
  turn_expires_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_member_name text;
  v_room public.rooms%rowtype;
  v_holder_approved boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select m.display_name into v_member_name
  from public.members m
  where m.room_id = p_room_id
    and m.user_id = v_uid
    and m.status = 'approved';

  if not found then
    raise exception 'Only approved speakers can take a turn' using errcode = '42501';
  end if;

  select * into v_room
  from public.rooms r
  where r.id = p_room_id
    and r.ended_at is null
    and r.created_at > now() - interval '12 hours'
  for update;

  if not found then
    raise exception 'Room not found or expired' using errcode = 'P0002';
  end if;

  if v_room.active_speaker_id is not null then
    select exists (
      select 1 from public.members m
      where m.room_id = p_room_id
        and m.user_id = v_room.active_speaker_id
        and m.status = 'approved'
    ) into v_holder_approved;
  end if;

  if v_room.active_speaker_id is null
     or v_room.active_speaker_id = v_uid
     or v_room.turn_expires_at is null
     or v_room.turn_expires_at <= now()
     or not v_holder_approved then
    update public.rooms as r
    set active_speaker_id = v_uid,
        active_speaker_name = v_member_name,
        turn_started_at = coalesce(
          case when v_room.active_speaker_id = v_uid then v_room.turn_started_at else null end,
          now()
        ),
        turn_expires_at = now() + interval '15 seconds'
    where r.id = p_room_id
    returning * into v_room;

    return query
    select true, v_room.active_speaker_id, v_room.active_speaker_name, v_room.turn_expires_at;
    return;
  end if;

  return query
  select false, v_room.active_speaker_id, v_room.active_speaker_name, v_room.turn_expires_at;
end;
$$;

-- Extend the active speaker's lease while they are still talking.
create or replace function public.renew_turn(p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
begin
  if v_uid is null then
    return false;
  end if;

  select * into v_room
  from public.rooms r
  where r.id = p_room_id
    and r.ended_at is null
    and r.created_at > now() - interval '12 hours'
  for update;

  if not found then
    return false;
  end if;

  if v_room.active_speaker_id <> v_uid then
    return false;
  end if;

  if not exists (
    select 1 from public.members m
    where m.room_id = p_room_id
      and m.user_id = v_uid
      and m.status = 'approved'
  ) then
    return false;
  end if;

  update public.rooms
  set turn_expires_at = now() + interval '15 seconds'
  where id = p_room_id;

  return true;
end;
$$;

-- Release the current turn (allowed for the active speaker OR the reader).
create or replace function public.release_turn(p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_room
  from public.rooms r
  where r.id = p_room_id
  for update;

  if not found then
    return false;
  end if;

  if v_room.reader_id <> v_uid and v_room.active_speaker_id is distinct from v_uid then
    raise exception 'Only the active speaker or reader can end this turn' using errcode = '42501';
  end if;

  update public.rooms
  set active_speaker_id = null,
      active_speaker_name = null,
      turn_started_at = null,
      turn_expires_at = null
  where id = p_room_id;

  return true;
end;
$$;

revoke all on function public.claim_turn(uuid) from public;
revoke all on function public.renew_turn(uuid) from public;
revoke all on function public.release_turn(uuid) from public;

grant execute on function public.claim_turn(uuid) to authenticated;
grant execute on function public.renew_turn(uuid) to authenticated;
grant execute on function public.release_turn(uuid) to authenticated;
