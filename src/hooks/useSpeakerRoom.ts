import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { TurnCoordinator } from '../lib/micCoordinator';
import {
  claimTurn,
  fetchMissedMessages,
  fetchOwnMembership,
  fetchRoom,
  joinRoom,
  releaseTurn,
  renewTurn,
  sendRoomMessage,
} from '../lib/roomService';
import { ensureAnonymousAuth, getSupabaseClient } from '../lib/supabase';
import type {
  ActiveTurn,
  ConnectionState,
  Member,
  MessageRow,
  Room,
} from '../types/caption';

export type SpeakerPhase =
  | 'join_form'
  | 'pending'
  | 'approved'
  | 'removed'
  | 'room_ended';

export type TurnClaimStatus = 'granted' | 'busy' | 'error';

export interface SpeakerMessage {
  id: number;
  text: string;
  isFromReader: boolean;
  createdAt: string;
}

export function useSpeakerRoom() {
  const [phase, setPhase] = useState<SpeakerPhase>('join_form');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [roomCode, setRoomCode] = useState<string>('');
  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string>('');
  const [connectionState, setConnectionState] =
    useState<ConnectionState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const [isClaimingTurn, setIsClaimingTurn] = useState(false);
  const [activeTurn, setActiveTurn] = useState<ActiveTurn | null>(null);
  const [readerReplies, setReaderReplies] = useState<SpeakerMessage[]>([]);
  const [sentHistory, setSentHistory] = useState<SpeakerMessage[]>([]);

  const coordinatorRef = useRef(new TurnCoordinator());
  const broadcastChannelRef = useRef<RealtimeChannel | null>(null);
  const broadcastReadyRef = useRef(false);
  const fallbackLeaseActiveRef = useRef(false);
  const lastMessageIdRef = useRef(0);
  const seenDbIdsRef = useRef(new Set<number>());
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = userId;
  const displayNameRef = useRef('');
  displayNameRef.current = displayName;

  const appendMessageRow = useCallback((row: MessageRow) => {
    if (seenDbIdsRef.current.has(row.id)) return;
    seenDbIdsRef.current.add(row.id);
    if (row.id > lastMessageIdRef.current) {
      lastMessageIdRef.current = row.id;
    }

    const item: SpeakerMessage = {
      id: row.id,
      text: row.text,
      isFromReader: row.sender_id !== userIdRef.current,
      createdAt: row.created_at,
    };

    if (item.isFromReader) {
      setReaderReplies((prev) => [...prev, item]);
    } else {
      setSentHistory((prev) => [...prev.slice(-19), item]);
    }
  }, []);

  const teardownAndClearRoom = useCallback(() => {
    const client = getSupabaseClient();
    if (client && broadcastChannelRef.current) {
      void client.removeChannel(broadcastChannelRef.current);
    }
    broadcastChannelRef.current = null;
    broadcastReadyRef.current = false;
    fallbackLeaseActiveRef.current = false;
    coordinatorRef.current.clearTurn();
    setActiveTurn(null);
    setConnectionState('idle');
  }, []);

  // Watch own membership status while pending or approved
  useEffect(() => {
    if (!roomId || !userId || (phase !== 'pending' && phase !== 'approved')) {
      return;
    }

    const client = getSupabaseClient();
    if (!client) return;

    let disposed = false;

    const checkMembership = async () => {
      try {
        const [member, room] = await Promise.all([
          fetchOwnMembership(roomId, userId),
          fetchRoom(roomId),
        ]);
        if (disposed) return;
        if (!room || room.ended_at) {
          teardownAndClearRoom();
          setPhase('room_ended');
          return;
        }
        if (!member || member.status === 'removed') {
          teardownAndClearRoom();
          setPhase('removed');
          return;
        }
        if (member.status === 'approved' && phase !== 'approved') {
          setPhase('approved');
        }
      } catch {
        // Ignore transient poll errors while reconnecting
      }
    };

    const memberChannel = client
      .channel(`speaker-member:${roomId}:${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'members',
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          if (disposed) return;
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as Partial<Member>;
            if (oldRow.user_id === userId) {
              teardownAndClearRoom();
              setPhase('room_ended');
            }
            return;
          }
          const updated = payload.new as Member;
          if (updated.user_id !== userId) return;
          if (updated.status === 'approved') {
            setPhase('approved');
          } else if (updated.status === 'removed') {
            teardownAndClearRoom();
            setPhase('removed');
          }
        }
      )
      .subscribe();

    const poll =
      phase === 'pending'
        ? setInterval(() => {
            void checkMembership();
          }, 4000)
        : null;

    return () => {
      disposed = true;
      if (poll) clearInterval(poll);
      void client.removeChannel(memberChannel);
    };
  }, [phase, roomId, teardownAndClearRoom, userId]);

  // Once approved, subscribe to room turn changes, messages, and Private Broadcast
  useEffect(() => {
    if (phase !== 'approved' || !roomId || !userId) return;

    const client = getSupabaseClient();
    if (!client) return;

    let disposed = false;
    let msgChannel: RealtimeChannel | null = null;
    let bcChannel: RealtimeChannel | null = null;
    let msgReady = false;
    let bcReady = false;

    const syncConnection = () => {
      if (disposed) return;
      if (msgReady && bcReady) {
        setConnectionState('connected');
      } else if (msgReady || bcReady) {
        setConnectionState('reconnecting');
      }
    };

    const catchUpState = async () => {
      try {
        const [room, missed] = await Promise.all([
          fetchRoom(roomId),
          fetchMissedMessages(roomId, lastMessageIdRef.current),
        ]);
        if (disposed) return;
        if (!room || room.ended_at) {
          teardownAndClearRoom();
          setPhase('room_ended');
          return;
        }
        if (
          room.active_speaker_id ||
          !fallbackLeaseActiveRef.current ||
          !coordinatorRef.current.getActiveTurn(Date.now())
        ) {
          setActiveTurn(coordinatorRef.current.syncFromRoom(room));
        }
        for (const row of missed) {
          appendMessageRow(row);
        }
      } catch {
        try {
          const [member, room] = await Promise.all([
            fetchOwnMembership(roomId, userId),
            fetchRoom(roomId),
          ]);
          if (disposed) return;
          if (!room || room.ended_at) {
            teardownAndClearRoom();
            setPhase('room_ended');
          } else if (!member || member.status === 'removed') {
            teardownAndClearRoom();
            setPhase('removed');
          }
        } catch {
          // Transient offline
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

        msgChannel = client
          .channel(`speaker-msgs:${roomId}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'rooms',
              filter: `id=eq.${roomId}`,
            },
            (payload) => {
              if (disposed) return;
              const updatedRoom = payload.new as Room;
              if (
                updatedRoom.active_speaker_id ||
                !fallbackLeaseActiveRef.current ||
                !coordinatorRef.current.getActiveTurn(Date.now())
              ) {
                setActiveTurn(coordinatorRef.current.syncFromRoom(updatedRoom));
              }
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'messages',
              filter: `room_id=eq.${roomId}`,
            },
            (payload) => {
              if (disposed) return;
              appendMessageRow(payload.new as MessageRow);
            }
          )
          .subscribe((status) => {
            if (disposed) return;
            if (status === 'SUBSCRIBED') {
              msgReady = true;
              syncConnection();
              void catchUpState();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              msgReady = false;
              setConnectionState('reconnecting');
            } else if (status === 'CLOSED') {
              msgReady = false;
              setConnectionState('disconnected');
            }
          });

        bcChannel = client
          .channel(`room:${roomId}`, {
            config: { private: true },
          })
          .on('broadcast', { event: 'turn_changed' }, () => {
            if (disposed) return;
            void fetchRoom(roomId)
              .then((fresh) => {
                if (disposed || !fresh) return;
                if (
                  fresh.active_speaker_id ||
                  !fallbackLeaseActiveRef.current ||
                  !coordinatorRef.current.getActiveTurn(Date.now())
                ) {
                  setActiveTurn(coordinatorRef.current.syncFromRoom(fresh));
                }
              })
              .catch(() => {});
          })
          .on('broadcast', { event: 'turn_fallback' }, ({ payload }) => {
            if (disposed || !payload) return;
            const active = Boolean(payload.active);
            const speakerId =
              typeof payload.speakerId === 'string' ? payload.speakerId : '';
            const speakerName =
              typeof payload.speakerName === 'string'
                ? payload.speakerName
                : 'Speaker';
            const expiresAt =
              typeof payload.expiresAt === 'string'
                ? payload.expiresAt
                : new Date(Date.now() + 15_000).toISOString();

            if (!active) {
              const cur = coordinatorRef.current.getActiveTurn();
              if (!speakerId || cur?.speakerId === speakerId) {
                fallbackLeaseActiveRef.current = false;
                coordinatorRef.current.clearTurn();
                setActiveTurn(null);
              }
              return;
            }

            if (speakerId) {
              const synced = coordinatorRef.current.setTurn(
                speakerId,
                speakerName,
                expiresAt
              );
              setActiveTurn(synced);
            }
          })
          .subscribe((status) => {
            if (disposed) return;
            if (status === 'SUBSCRIBED') {
              bcReady = true;
              broadcastReadyRef.current = true;
              syncConnection();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              bcReady = false;
              broadcastReadyRef.current = false;
              setConnectionState('reconnecting');
            } else if (status === 'CLOSED') {
              bcReady = false;
              broadcastReadyRef.current = false;
              setConnectionState('disconnected');
            }
          });

        broadcastChannelRef.current = bcChannel;
      } catch (err) {
        if (!disposed) {
          setConnectionState('disconnected');
          setError(
            err instanceof Error ? err.message : 'Failed to connect to room.'
          );
        }
      }
    })();

    const watchdog = setInterval(() => {
      const stillValid = coordinatorRef.current.getActiveTurn(Date.now());
      setActiveTurn((prev) => {
        if (prev && !stillValid) return null;
        return prev;
      });
    }, 1000);

    const handleOnline = () => {
      void catchUpState();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      disposed = true;
      clearInterval(watchdog);
      window.removeEventListener('online', handleOnline);
      broadcastReadyRef.current = false;
      broadcastChannelRef.current = null;
      if (msgChannel) void client.removeChannel(msgChannel);
      if (bcChannel) void client.removeChannel(bcChannel);
    };
  }, [appendMessageRow, phase, roomId, teardownAndClearRoom, userId]);

  const join = useCallback(async (code: string, name: string) => {
    setIsJoining(true);
    setError(null);
    lastMessageIdRef.current = 0;
    seenDbIdsRef.current.clear();
    setReaderReplies([]);
    setSentHistory([]);

    try {
      const res = await joinRoom(code, name);
      setRoomId(res.roomId);
      setRoomCode(code.replace(/\D/g, ''));
      setUserId(res.userId);
      setDisplayName(name.trim());
      if (res.status === 'approved') {
        setPhase('approved');
      } else if (res.status === 'removed') {
        setPhase('removed');
      } else {
        setPhase('pending');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join room.');
    } finally {
      setIsJoining(false);
    }
  }, []);

  const claimMyTurn = useCallback(async (): Promise<TurnClaimStatus> => {
    if (!roomId || isClaimingTurn) return 'busy';
    setIsClaimingTurn(true);
    setError(null);
    try {
      const res = await claimTurn(roomId);
      if (res.activeSpeakerId && res.activeSpeakerName) {
        fallbackLeaseActiveRef.current = false;
        const synced = coordinatorRef.current.setTurn(
          res.activeSpeakerId,
          res.activeSpeakerName,
          res.turnExpiresAt
        );
        setActiveTurn(synced);
      } else {
        coordinatorRef.current.clearTurn();
        setActiveTurn(null);
      }
      if (res.granted && broadcastChannelRef.current && broadcastReadyRef.current) {
        void broadcastChannelRef.current.send({
          type: 'broadcast',
          event: 'turn_changed',
          payload: { activeSpeakerId: res.activeSpeakerId },
        });
      }
      return res.granted ? 'granted' : 'busy';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not start turn.';
      if (/ambiguous/i.test(msg) && userIdRef.current) {
        const current = coordinatorRef.current.getActiveTurn(Date.now());
        if (current && current.speakerId !== userIdRef.current) {
          setActiveTurn(current);
          return 'busy';
        }
        const expiresAt = new Date(Date.now() + 15_000).toISOString();
        const myName = displayNameRef.current || 'Speaker';
        fallbackLeaseActiveRef.current = true;
        const synced = coordinatorRef.current.setTurn(
          userIdRef.current,
          myName,
          expiresAt
        );
        setActiveTurn(synced);
        if (broadcastChannelRef.current && broadcastReadyRef.current) {
          void broadcastChannelRef.current.send({
            type: 'broadcast',
            event: 'turn_fallback',
            payload: {
              active: true,
              speakerId: userIdRef.current,
              speakerName: myName,
              expiresAt,
            },
          });
        }
        return 'granted';
      }
      setError(msg);
      return 'error';
    } finally {
      setIsClaimingTurn(false);
    }
  }, [isClaimingTurn, roomId]);

  const renewMyTurn = useCallback(async (): Promise<boolean> => {
    if (!roomId) return false;
    if (fallbackLeaseActiveRef.current && userIdRef.current) {
      const expiresAt = new Date(Date.now() + 15_000).toISOString();
      const myName = displayNameRef.current || 'Speaker';
      const synced = coordinatorRef.current.setTurn(
        userIdRef.current,
        myName,
        expiresAt
      );
      setActiveTurn(synced);
      if (broadcastChannelRef.current && broadcastReadyRef.current) {
        void broadcastChannelRef.current.send({
          type: 'broadcast',
          event: 'turn_fallback',
          payload: {
            active: true,
            speakerId: userIdRef.current,
            speakerName: myName,
            expiresAt,
          },
        });
      }
      return true;
    }
    return renewTurn(roomId);
  }, [roomId]);

  const releaseMyTurn = useCallback(async () => {
    if (!roomId) return;
    const wasFallback = fallbackLeaseActiveRef.current;
    fallbackLeaseActiveRef.current = false;
    coordinatorRef.current.clearTurn();
    setActiveTurn(null);
    if (wasFallback) {
      if (
        broadcastChannelRef.current &&
        broadcastReadyRef.current &&
        userIdRef.current
      ) {
        void broadcastChannelRef.current.send({
          type: 'broadcast',
          event: 'turn_fallback',
          payload: {
            active: false,
            speakerId: userIdRef.current,
          },
        });
      }
      return;
    }
    try {
      await releaseTurn(roomId);
      if (broadcastChannelRef.current && broadcastReadyRef.current) {
        void broadcastChannelRef.current.send({
          type: 'broadcast',
          event: 'turn_changed',
          payload: { activeSpeakerId: null },
        });
      }
    } catch {
      // Ignore if turn was already cleared or room ended
    }
  }, [roomId]);

  const broadcastInterim = useCallback((text: string) => {
    const ch = broadcastChannelRef.current;
    if (!ch || !broadcastReadyRef.current || !userIdRef.current) return;
    void ch.send({
      type: 'broadcast',
      event: 'interim',
      payload: {
        senderId: userIdRef.current,
        text,
      },
    });
  }, []);

  const sendCaption = useCallback(
    async (text: string, lang = 'en') => {
      if (!roomId) return;
      try {
        const row = await sendRoomMessage(roomId, text, lang);
        appendMessageRow(row);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Could not send caption.'
        );
      }
    },
    [appendMessageRow, roomId]
  );

  const leaveRoom = useCallback(() => {
    if (
      roomId &&
      userIdRef.current &&
      activeTurn?.speakerId === userIdRef.current
    ) {
      if (
        fallbackLeaseActiveRef.current &&
        broadcastChannelRef.current &&
        broadcastReadyRef.current
      ) {
        void broadcastChannelRef.current.send({
          type: 'broadcast',
          event: 'turn_fallback',
          payload: { active: false, speakerId: userIdRef.current },
        });
      } else {
        void releaseTurn(roomId).catch(() => {});
      }
    }
    teardownAndClearRoom();
    setRoomId(null);
    setRoomCode('');
    setReaderReplies([]);
    setSentHistory([]);
    setError(null);
    setPhase('join_form');
  }, [activeTurn?.speakerId, roomId, teardownAndClearRoom]);

  const isMyTurn = Boolean(userId && activeTurn?.speakerId === userId);
  const otherSpeakerName =
    activeTurn && userId && activeTurn.speakerId !== userId
      ? activeTurn.speakerName
      : null;

  return {
    phase,
    roomId,
    roomCode,
    displayName,
    connectionState,
    error,
    isJoining,
    isClaimingTurn,
    activeTurn,
    isMyTurn,
    otherSpeakerName,
    readerReplies,
    sentHistory,
    join,
    claimMyTurn,
    renewMyTurn,
    releaseMyTurn,
    broadcastInterim,
    sendCaption,
    leaveRoom,
    clearError: () => setError(null),
  };
}
