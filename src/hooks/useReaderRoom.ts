import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { TurnCoordinator } from '../lib/micCoordinator';
import {
  createRoom,
  endRoom,
  fetchMembers,
  fetchMissedMessages,
  fetchRoom,
  releaseTurn,
  sendRoomMessage,
  updateMemberStatus,
} from '../lib/roomService';
import { ensureAnonymousAuth, getSupabaseClient } from '../lib/supabase';
import type {
  ActiveTurn,
  CaptionItem,
  ConnectionState,
  InterimCaption,
  Member,
  MessageRow,
  Room,
} from '../types/caption';

const SESSION_ROOM_KEY = 'talktext_active_reader_room_id';

interface UseReaderRoomOptions {
  onNewRemoteCaption: (caption: CaptionItem) => void;
  onActiveTurnChange: (turn: ActiveTurn | null) => void;
}

export function useReaderRoom({
  onNewRemoteCaption,
  onActiveTurnChange,
}: UseReaderRoomOptions) {
  const [room, setRoom] = useState<Room | null>(null);
  const [readerUserId, setReaderUserId] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [connectionState, setConnectionState] =
    useState<ConnectionState>('idle');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [activeTurn, setActiveTurn] = useState<ActiveTurn | null>(null);
  const [remoteInterim, setRemoteInterim] = useState<InterimCaption | null>(
    null
  );

  const onNewRemoteCaptionRef = useRef(onNewRemoteCaption);
  const onActiveTurnChangeRef = useRef(onActiveTurnChange);
  onNewRemoteCaptionRef.current = onNewRemoteCaption;
  onActiveTurnChangeRef.current = onActiveTurnChange;

  const coordinatorRef = useRef(new TurnCoordinator());
  const membersRef = useRef<Member[]>([]);
  membersRef.current = members;
  const readerUserIdRef = useRef<string | null>(null);
  readerUserIdRef.current = readerUserId;
  const lastNotifiedSpeakerIdRef = useRef<string | null>(null);
  const broadcastChannelRef = useRef<RealtimeChannel | null>(null);

  const lastMessageIdRef = useRef(0);
  const seenDbIdsRef = useRef(new Set<number>());

  const applyTurnState = useCallback((nextTurn: ActiveTurn | null) => {
    setActiveTurn(nextTurn);
    const nextId = nextTurn?.speakerId ?? null;
    if (!nextTurn) {
      setRemoteInterim(null);
    }
    if (lastNotifiedSpeakerIdRef.current !== nextId) {
      lastNotifiedSpeakerIdRef.current = nextId;
      onActiveTurnChangeRef.current(nextTurn);
    }
  }, []);

  const getApprovedMemberName = useCallback((userId: string): string | null => {
    const found = membersRef.current.find(
      (m) => m.user_id === userId && m.status === 'approved'
    );
    return found ? found.display_name : null;
  }, []);

  const deliverMessageRow = useCallback((row: MessageRow) => {
    if (seenDbIdsRef.current.has(row.id)) return;
    seenDbIdsRef.current.add(row.id);
    if (row.id > lastMessageIdRef.current) {
      lastMessageIdRef.current = row.id;
    }

    if (row.sender_id === readerUserIdRef.current) return;

    const senderMember = membersRef.current.find(
      (m) => m.user_id === row.sender_id
    );
    const senderName = senderMember?.display_name || 'Speaker';

    setRemoteInterim((prev) =>
      prev && prev.senderId === row.sender_id ? null : prev
    );

    onNewRemoteCaptionRef.current({
      id: `db-${row.id}`,
      dbId: row.id,
      senderId: row.sender_id,
      senderName,
      isLocal: false,
      text: row.text,
      lang: row.lang,
      createdAt: row.created_at,
    });
  }, []);

  useEffect(() => {
    const savedRoomId = sessionStorage.getItem(SESSION_ROOM_KEY);
    if (!savedRoomId) return;

    let cancelled = false;
    void (async () => {
      try {
        const { userId } = await ensureAnonymousAuth();
        const existing = await fetchRoom(savedRoomId);
        if (cancelled) return;
        if (!existing || existing.ended_at || existing.reader_id !== userId) {
          sessionStorage.removeItem(SESSION_ROOM_KEY);
          return;
        }
        setReaderUserId(userId);
        setRoom(existing);
      } catch {
        // One-phone mode stays active if Supabase is unreachable
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!room) {
      setConnectionState('idle');
      setMembers([]);
      setRemoteInterim(null);
      coordinatorRef.current.clearTurn();
      applyTurnState(null);
      return;
    }

    const client = getSupabaseClient();
    if (!client) return;

    const activeRoomId = room.id;
    let disposed = false;
    let dbChannel: RealtimeChannel | null = null;
    let broadcastChannel: RealtimeChannel | null = null;
    let dbConnected = false;
    let broadcastConnected = false;

    const initialTurn = coordinatorRef.current.syncFromRoom(room);
    applyTurnState(initialTurn);

    const updateConnStatus = () => {
      if (disposed) return;
      if (dbConnected && broadcastConnected) {
        setConnectionState('connected');
      } else if (dbConnected || broadcastConnected) {
        setConnectionState('reconnecting');
      }
    };

    const catchUpState = async () => {
      try {
        const [freshRoom, freshMembers, missed] = await Promise.all([
          fetchRoom(activeRoomId),
          fetchMembers(activeRoomId),
          fetchMissedMessages(activeRoomId, lastMessageIdRef.current),
        ]);
        if (disposed) return;
        if (freshRoom) {
          const syncedTurn = coordinatorRef.current.syncFromRoom(freshRoom);
          applyTurnState(syncedTurn);
        }
        setMembers(freshMembers);
        membersRef.current = freshMembers;
        for (const msg of missed) {
          deliverMessageRow(msg);
        }
      } catch (err) {
        if (!disposed) {
          setRoomError(
            err instanceof Error ? err.message : 'Failed to sync room updates.'
          );
        }
      }
    };

    setConnectionState('connecting');
    void (async () => {
      try {
        await ensureAnonymousAuth();
        if (disposed) return;
        await catchUpState();
        if (disposed) return;

        dbChannel = client
          .channel(`room-db:${activeRoomId}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'rooms',
              filter: `id=eq.${activeRoomId}`,
            },
            (payload) => {
              if (disposed) return;
              const updatedRoom = payload.new as Room;
              const nextTurn = coordinatorRef.current.syncFromRoom(updatedRoom);
              applyTurnState(nextTurn);
            }
          )
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'members',
              filter: `room_id=eq.${activeRoomId}`,
            },
            (payload) => {
              if (disposed) return;
              if (payload.eventType === 'DELETE') {
                const oldRow = payload.old as Partial<Member>;
                if (oldRow.user_id) {
                  setMembers((prev) =>
                    prev.filter((m) => m.user_id !== oldRow.user_id)
                  );
                }
                return;
              }
              const updated = payload.new as Member;
              setMembers((prev) => {
                const idx = prev.findIndex(
                  (m) => m.user_id === updated.user_id
                );
                if (idx === -1) return [...prev, updated];
                const next = [...prev];
                next[idx] = updated;
                return next;
              });
              if (
                updated.status === 'removed' &&
                coordinatorRef.current.getActiveTurn()?.speakerId ===
                  updated.user_id
              ) {
                coordinatorRef.current.clearTurn();
                applyTurnState(null);
              }
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'messages',
              filter: `room_id=eq.${activeRoomId}`,
            },
            (payload) => {
              if (disposed) return;
              deliverMessageRow(payload.new as MessageRow);
            }
          )
          .subscribe((status) => {
            if (disposed) return;
            if (status === 'SUBSCRIBED') {
              dbConnected = true;
              updateConnStatus();
              void catchUpState();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              dbConnected = false;
              setConnectionState('reconnecting');
            } else if (status === 'CLOSED') {
              dbConnected = false;
              setConnectionState('disconnected');
            }
          });

        broadcastChannel = client
          .channel(`room:${activeRoomId}`, {
            config: { private: true },
          })
          .on('broadcast', { event: 'interim' }, ({ payload }) => {
            if (disposed || !payload) return;
            const senderId = String(payload.senderId ?? '');
            const approvedName = getApprovedMemberName(senderId);
            if (!approvedName) return;

            // Only accept live interim from the current turn holder
            const active = coordinatorRef.current.getActiveTurn();
            if (active && active.speakerId !== senderId) return;

            const text = String(payload.text ?? '');
            if (!text.trim()) {
              setRemoteInterim(null);
              return;
            }
            setRemoteInterim({
              senderId,
              senderName: approvedName,
              text,
              updatedAt: Date.now(),
            });
          })
          .on('broadcast', { event: 'turn_changed' }, () => {
            if (disposed) return;
            void fetchRoom(activeRoomId)
              .then((fresh) => {
                if (disposed || !fresh) return;
                const nextTurn = coordinatorRef.current.syncFromRoom(fresh);
                applyTurnState(nextTurn);
              })
              .catch(() => {});
          })
          .on('broadcast', { event: 'turn_fallback' }, ({ payload }) => {
            if (disposed || !payload) return;
            const active = Boolean(payload.active);
            const speakerId = String(payload.speakerId ?? '');
            if (!active) {
              const cur = coordinatorRef.current.getActiveTurn();
              if (!speakerId || cur?.speakerId === speakerId) {
                coordinatorRef.current.clearTurn();
                applyTurnState(null);
              }
              return;
            }
            const approvedName = getApprovedMemberName(speakerId);
            if (!approvedName) return;
            const expiresAt =
              typeof payload.expiresAt === 'string'
                ? payload.expiresAt
                : new Date(Date.now() + 15_000).toISOString();
            const synced = coordinatorRef.current.setTurn(
              speakerId,
              approvedName,
              expiresAt
            );
            applyTurnState(synced);
          })
          .subscribe((status) => {
            if (disposed) return;
            if (status === 'SUBSCRIBED') {
              broadcastConnected = true;
              updateConnStatus();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              broadcastConnected = false;
              setConnectionState('reconnecting');
            } else if (status === 'CLOSED') {
              broadcastConnected = false;
              setConnectionState('disconnected');
            }
          });

        broadcastChannelRef.current = broadcastChannel;
      } catch (err) {
        if (!disposed) {
          setConnectionState('disconnected');
          setRoomError(
            err instanceof Error
              ? err.message
              : 'Could not connect room realtime.'
          );
        }
      }
    })();

    // Watchdog clears expired turn leases when a speaker phone disconnects abruptly
    const watchdog = setInterval(() => {
      const current = coordinatorRef.current.getActiveTurn(Date.now());
      if (!current && lastNotifiedSpeakerIdRef.current !== null) {
        applyTurnState(null);
      }
      setRemoteInterim((prev) =>
        prev && Date.now() - prev.updatedAt > 6000 ? null : prev
      );
    }, 1000);

    const handleOnline = () => {
      void catchUpState();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      disposed = true;
      clearInterval(watchdog);
      window.removeEventListener('online', handleOnline);
      broadcastChannelRef.current = null;
      if (dbChannel) void client.removeChannel(dbChannel);
      if (broadcastChannel) void client.removeChannel(broadcastChannel);
    };
  }, [applyTurnState, deliverMessageRow, getApprovedMemberName, room]);

  const startRoom = useCallback(async () => {
    if (room || isCreating) return;
    setIsCreating(true);
    setRoomError(null);
    try {
      lastMessageIdRef.current = 0;
      seenDbIdsRef.current.clear();
      const { room: created, userId } = await createRoom();
      sessionStorage.setItem(SESSION_ROOM_KEY, created.id);
      setReaderUserId(userId);
      setRoom(created);
    } catch (err) {
      setRoomError(
        err instanceof Error
          ? err.message
          : 'Could not start multi-phone room. One-phone mode still works.'
      );
    } finally {
      setIsCreating(false);
    }
  }, [isCreating, room]);

  const approveMember = useCallback(
    async (userId: string) => {
      if (!room) return;
      setRoomError(null);
      try {
        await updateMemberStatus(room.id, userId, 'approved');
        setMembers((prev) =>
          prev.map((m) =>
            m.user_id === userId ? { ...m, status: 'approved' } : m
          )
        );
      } catch (err) {
        setRoomError(
          err instanceof Error ? err.message : 'Failed to approve speaker.'
        );
      }
    },
    [room]
  );

  const removeMember = useCallback(
    async (userId: string) => {
      if (!room) return;
      setRoomError(null);
      try {
        await updateMemberStatus(room.id, userId, 'removed');
        setMembers((prev) =>
          prev.map((m) =>
            m.user_id === userId ? { ...m, status: 'removed' } : m
          )
        );
        if (coordinatorRef.current.getActiveTurn()?.speakerId === userId) {
          coordinatorRef.current.clearTurn();
          applyTurnState(null);
        }
      } catch (err) {
        setRoomError(
          err instanceof Error ? err.message : 'Failed to remove speaker.'
        );
      }
    },
    [applyTurnState, room]
  );

  const endCurrentTurn = useCallback(async () => {
    if (!room) return;
    setRoomError(null);
    coordinatorRef.current.clearTurn();
    applyTurnState(null);
    try {
      if (broadcastChannelRef.current) {
        void broadcastChannelRef.current.send({
          type: 'broadcast',
          event: 'turn_fallback',
          payload: { active: false },
        });
      }
      await releaseTurn(room.id);
      if (broadcastChannelRef.current) {
        void broadcastChannelRef.current.send({
          type: 'broadcast',
          event: 'turn_changed',
          payload: { activeSpeakerId: null },
        });
      }
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'Failed to end speaking turn.'
      );
    }
  }, [applyTurnState, room]);

  const endActiveRoom = useCallback(async () => {
    if (!room) return;
    setRoomError(null);
    const idToDelete = room.id;
    sessionStorage.removeItem(SESSION_ROOM_KEY);
    coordinatorRef.current.clearTurn();
    applyTurnState(null);
    setRoom(null);
    setMembers([]);
    setRemoteInterim(null);
    try {
      await endRoom(idToDelete);
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'Failed to end room on server.'
      );
    }
  }, [applyTurnState, room]);

  const sendReaderReplyToRoom = useCallback(
    async (text: string, lang = 'en'): Promise<number | null> => {
      if (!room) return null;
      const inserted = await sendRoomMessage(room.id, text, lang);
      seenDbIdsRef.current.add(inserted.id);
      if (inserted.id > lastMessageIdRef.current) {
        lastMessageIdRef.current = inserted.id;
      }
      return inserted.id;
    },
    [room]
  );

  const clearRoomError = useCallback(() => setRoomError(null), []);

  return {
    room,
    members,
    connectionState,
    roomError,
    isCreating,
    activeTurn,
    remoteInterims: remoteInterim ? [remoteInterim] : [],
    startRoom,
    approveMember,
    removeMember,
    endCurrentTurn,
    endActiveRoom,
    sendReaderReplyToRoom,
    clearRoomError,
  };
}
