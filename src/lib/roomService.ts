import type { Member, MemberStatus, MessageRow, Room } from '../types/caption';
import { ensureAnonymousAuth } from './supabase';

const ROOM_COLUMNS =
  'id, code, reader_id, created_at, ended_at, active_speaker_id, active_speaker_name, turn_started_at, turn_expires_at';

export function generateRoomCode(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  const codeNum = bytes[0] % 1_000_000;
  return String(codeNum).padStart(6, '0');
}

export async function createRoom(): Promise<{ room: Room; userId: string }> {
  const { client, userId } = await ensureAnonymousAuth();

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode();
    const { data, error } = await client
      .from('rooms')
      .insert({ code, reader_id: userId })
      .select(ROOM_COLUMNS)
      .single();

    if (!error && data) {
      return { room: data as Room, userId };
    }

    if (error?.code !== '23505') {
      throw new Error(error?.message || 'Could not create room.');
    }
  }

  throw new Error('Could not generate a unique room code. Please try again.');
}

export async function fetchRoom(roomId: string): Promise<Room | null> {
  const { client } = await ensureAnonymousAuth();
  const { data, error } = await client
    .from('rooms')
    .select(ROOM_COLUMNS)
    .eq('id', roomId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }
  return (data as Room | null) ?? null;
}

export async function fetchMembers(roomId: string): Promise<Member[]> {
  const { client } = await ensureAnonymousAuth();
  const { data, error } = await client
    .from('members')
    .select('room_id, user_id, display_name, status, joined_at')
    .eq('room_id', roomId)
    .order('joined_at', { ascending: true });

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as Member[];
}

export async function fetchOwnMembership(
  roomId: string,
  userId: string
): Promise<Member | null> {
  const { client } = await ensureAnonymousAuth();
  const { data, error } = await client
    .from('members')
    .select('room_id, user_id, display_name, status, joined_at')
    .eq('room_id', roomId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }
  return (data as Member | null) ?? null;
}

export async function updateMemberStatus(
  roomId: string,
  userId: string,
  status: Extract<MemberStatus, 'approved' | 'removed'>
): Promise<void> {
  const { client } = await ensureAnonymousAuth();
  const { error } = await client
    .from('members')
    .update({ status })
    .eq('room_id', roomId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(error.message);
  }
}

export async function joinRoom(
  code: string,
  displayName: string
): Promise<{ roomId: string; status: MemberStatus; userId: string }> {
  const { client, userId } = await ensureAnonymousAuth();
  const cleanCode = code.replace(/\D/g, '');
  const cleanName = displayName.trim();

  const { data, error } = await client.rpc('join_room', {
    p_code: cleanCode,
    p_name: cleanName,
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.room_id) {
    throw new Error('Could not join room.');
  }

  return {
    roomId: row.room_id as string,
    status: row.status as MemberStatus,
    userId,
  };
}

export interface ClaimTurnResult {
  granted: boolean;
  activeSpeakerId: string | null;
  activeSpeakerName: string | null;
  turnExpiresAt: string | null;
}

export async function claimTurn(roomId: string): Promise<ClaimTurnResult> {
  const { client } = await ensureAnonymousAuth();
  const { data, error } = await client.rpc('claim_turn', {
    p_room_id: roomId,
  });
  if (error) {
    throw new Error(error.message);
  }
  const row = Array.isArray(data) ? data[0] : data;
  return {
    granted: Boolean(row?.granted),
    activeSpeakerId: (row?.active_speaker_id as string | null) ?? null,
    activeSpeakerName: (row?.active_speaker_name as string | null) ?? null,
    turnExpiresAt: (row?.turn_expires_at as string | null) ?? null,
  };
}

export async function renewTurn(roomId: string): Promise<boolean> {
  const { client } = await ensureAnonymousAuth();
  const { data, error } = await client.rpc('renew_turn', {
    p_room_id: roomId,
  });
  if (error) {
    return false;
  }
  return Boolean(data);
}

export async function releaseTurn(roomId: string): Promise<void> {
  const { client } = await ensureAnonymousAuth();
  const { error } = await client.rpc('release_turn', {
    p_room_id: roomId,
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function endRoom(roomId: string): Promise<void> {
  const { client } = await ensureAnonymousAuth();
  const { error } = await client.from('rooms').delete().eq('id', roomId);
  if (error) {
    throw new Error(error.message);
  }
}

export async function sendRoomMessage(
  roomId: string,
  text: string,
  lang = 'en'
): Promise<MessageRow> {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Message cannot be empty.');
  }
  const clipped = trimmed.slice(0, 1000);
  const { client, userId } = await ensureAnonymousAuth();

  const { data, error } = await client
    .from('messages')
    .insert({
      room_id: roomId,
      sender_id: userId,
      text: clipped,
      lang,
    })
    .select('id, room_id, sender_id, text, lang, created_at')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Could not send message.');
  }
  return data as MessageRow;
}

export async function fetchMissedMessages(
  roomId: string,
  afterId: number
): Promise<MessageRow[]> {
  const { client } = await ensureAnonymousAuth();
  const { data, error } = await client
    .from('messages')
    .select('id, room_id, sender_id, text, lang, created_at')
    .eq('room_id', roomId)
    .gt('id', afterId)
    .order('id', { ascending: true });

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as MessageRow[];
}
