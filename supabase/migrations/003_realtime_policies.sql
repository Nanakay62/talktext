-- 003_realtime_policies.sql
-- Private Realtime Broadcast channel policies on realtime.messages for room:{id}.
-- RLS is already enabled on realtime.messages by Supabase.

create policy "realtime_room_broadcast_select"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and realtime.topic() ~ '^room:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  and public.can_access_room(split_part(realtime.topic(), ':', 2)::uuid, auth.uid())
);

create policy "realtime_room_broadcast_insert"
on realtime.messages
for insert
to authenticated
with check (
  realtime.messages.extension = 'broadcast'
  and realtime.topic() ~ '^room:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  and public.can_access_room(split_part(realtime.topic(), ':', 2)::uuid, auth.uid())
);
