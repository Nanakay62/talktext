import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  KeyboardIcon,
  MicIcon,
  PauseIcon,
} from '../components/Icons';
import { IosPwaBanner } from '../components/IosPwaBanner';
import { ReplyComposer } from '../components/ReplyComposer';
import { StatusBar } from '../components/StatusBar';
import { usePreferences } from '../hooks/usePreferences';
import { useSpeakerRoom } from '../hooks/useSpeakerRoom';
import { isSpeechRecognitionSupported } from '../lib/device';
import { formatCaptionSentence } from '../lib/sentenceFormatter';
import { useSpeechRecognition } from '../lib/speech';
import { useWakeLock } from '../lib/wakeLock';
import {
  SPEECH_LANG_LABELS,
  type ReaderMicStatus,
  type SpeechLang,
} from '../types/caption';

const STORAGE_SPEAKER_NAME_KEY = 'talktext_speaker_name';
const SILENCE_RELEASE_MS = 10_000;

function readSavedName(): string {
  try {
    return localStorage.getItem(STORAGE_SPEAKER_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function JoinSpeakerPage() {
  const prefs = usePreferences();
  const [searchParams] = useSearchParams();
  const initialCode = (searchParams.get('code') ?? '')
    .replace(/\D/g, '')
    .slice(0, 6);

  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState(readSavedName);
  const [micWanted, setMicWanted] = useState(false);
  const [livePreview, setLivePreview] = useState('');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [turnNote, setTurnNote] = useState<string | null>(null);

  const room = useSpeakerRoom();
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (initialCode) {
      setCode(initialCode);
    }
  }, [initialCode]);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const stopSpeakingAndRelease = useCallback(
    (note?: string) => {
      clearSilenceTimer();
      setMicWanted(false);
      setLivePreview('');
      room.broadcastInterim('');
      void room.releaseMyTurn();
      if (note) setTurnNote(note);
    },
    [clearSilenceTimer, room]
  );

  const speech = useSpeechRecognition({
    lang: prefs.lang,
    engine: prefs.speechEngine,
    onInterim: (text) => {
      setLivePreview(text);
      room.broadcastInterim(text);
      if (text.trim() && micWanted) {
        resetSilenceTimerRef.current();
      }
    },
    onFinal: (text, finalLang) => {
      setLivePreview('');
      room.broadcastInterim('');
      const formatted = formatCaptionSentence(text);
      if (formatted) {
        void room.sendCaption(formatted, finalLang);
      }
      if (micWanted) {
        resetSilenceTimerRef.current();
      }
    },
  });

  const speechSupported =
    isSpeechRecognitionSupported() ||
    (prefs.speechEngine === 'auto' && speech.cloudAvailable);

  const resetSilenceTimerRef = useRef<() => void>(() => {});
  resetSilenceTimerRef.current = () => {
    clearSilenceTimer();
    silenceTimerRef.current = setTimeout(() => {
      speech.stop();
      stopSpeakingAndRelease('Turn released after 10s of silence.');
    }, SILENCE_RELEASE_MS);
  };

  useWakeLock(room.phase === 'approved' && micWanted);

  // Stop mic if reader ended our turn, another speaker holds turn, or room ended
  useEffect(() => {
    if (room.phase !== 'approved' && micWanted) {
      clearSilenceTimer();
      setMicWanted(false);
      speech.stop();
      setLivePreview('');
      return;
    }
    if (room.phase === 'approved' && micWanted && !room.isMyTurn && !room.isClaimingTurn) {
      clearSilenceTimer();
      setMicWanted(false);
      speech.stop();
      setLivePreview('');
      setTurnNote('Your speaking turn ended.');
    }
  }, [
    clearSilenceTimer,
    micWanted,
    room.isClaimingTurn,
    room.isMyTurn,
    room.phase,
    speech,
  ]);

  // Renew server turn lease every 5s while speaking; release on pagehide/offline
  useEffect(() => {
    if (room.phase !== 'approved' || !micWanted) return;

    resetSilenceTimerRef.current();
    const renewInterval = setInterval(() => {
      void room.renewMyTurn().then((ok) => {
        if (!ok) {
          speech.stop();
          clearSilenceTimer();
          setMicWanted(false);
          setLivePreview('');
          setTurnNote('Your speaking turn ended.');
        }
      });
    }, 5000);

    const handleDisconnect = () => {
      speech.stop();
      stopSpeakingAndRelease();
    };
    window.addEventListener('pagehide', handleDisconnect);
    window.addEventListener('offline', handleDisconnect);

    return () => {
      clearInterval(renewInterval);
      clearSilenceTimer();
      window.removeEventListener('pagehide', handleDisconnect);
      window.removeEventListener('offline', handleDisconnect);
    };
  }, [clearSilenceTimer, micWanted, room, speech, stopSpeakingAndRelease]);

  const handleSubmitJoin = async (e: FormEvent) => {
    e.preventDefault();
    const cleanCode = code.replace(/\D/g, '');
    const cleanName = name.trim();
    if (cleanCode.length !== 6 || !cleanName) return;

    try {
      localStorage.setItem(STORAGE_SPEAKER_NAME_KEY, cleanName);
    } catch {
      // Ignore storage errors
    }

    await room.join(cleanCode, cleanName);
  };

  const handleToggleSpeakerMic = async () => {
    setTurnNote(null);

    if (micWanted) {
      speech.stop();
      stopSpeakingAndRelease();
      return;
    }

    if (room.otherSpeakerName) {
      return;
    }

    const claimResult = await room.claimMyTurn();
    if (claimResult !== 'granted') {
      if (claimResult === 'busy') {
        setTurnNote('Another speaker is currently talking.');
      }
      return;
    }

    setMicWanted(true);
    const started = speech.start();
    if (!started) {
      stopSpeakingAndRelease();
    }
  };

  const micStatus: ReaderMicStatus = (() => {
    if (!speechSupported || speech.state === 'error' || speech.error?.fatal) {
      return 'error';
    }
    if (micWanted && speech.state === 'restarting') return 'restarting';
    if (micWanted && speech.state === 'listening') return 'listening';
    return 'idle';
  })();

  if (room.phase === 'join_form') {
    const cleanCode = code.replace(/\D/g, '');
    const canSubmit =
      cleanCode.length === 6 && name.trim().length > 0 && !room.isJoining;

    return (
      <div className="app-viewport">
        <div className="app-column">
          <StatusBar
            title="Join as speaker"
            micStatus="idle"
            rightSlot={
              <Link to="/" className="btn-chip">
                Reader
              </Link>
            }
          />
          <main className="speaker-scroll">
            <form
              className="card-solid"
              onSubmit={(e) => void handleSubmitJoin(e)}
            >
              <h2 style={{ margin: 0, fontSize: '1.3rem' }}>
                Enter room code
              </h2>
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Enter the 6-digit code shown on Adei&apos;s phone and your name.
              </p>

              {room.error && (
                <div className="alert-banner alert-banner--error" role="alert">
                  <span>{room.error}</span>
                </div>
              )}

              <label className="field-label">
                <span>6-digit code</span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  className="code-input"
                  placeholder="000000"
                  maxLength={6}
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  required
                />
              </label>

              <label className="field-label">
                <span>Your name</span>
                <input
                  type="text"
                  className="text-input"
                  placeholder="e.g. Ama or Kwame"
                  maxLength={40}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>

              <button
                type="submit"
                className="btn-primary-pill"
                disabled={!canSubmit}
              >
                {room.isJoining ? 'Joining...' : 'Join room'}
              </button>
            </form>
          </main>
        </div>
      </div>
    );
  }

  if (room.phase === 'pending') {
    return (
      <div className="app-viewport">
        <div className="app-column">
          <StatusBar title="Join as speaker" micStatus="idle" />
          <main className="speaker-scroll">
            <div className="card-solid" style={{ marginTop: 24 }}>
              <h2 style={{ margin: 0, fontSize: '1.45rem' }}>
                Waiting for approval
              </h2>
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Ask Adei to approve <strong>{room.displayName}</strong> in room{' '}
                <strong>{room.roomCode}</strong>.
              </p>
              <button
                type="button"
                className="btn-chip"
                onClick={room.leaveRoom}
              >
                Cancel
              </button>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (room.phase === 'removed' || room.phase === 'room_ended') {
    return (
      <div className="app-viewport">
        <div className="app-column">
          <StatusBar
            title="Adei's TalkText"
            micStatus="idle"
            connectionState="disconnected"
          />
          <main className="speaker-scroll">
            <div className="card-solid" style={{ marginTop: 24 }}>
              <h2 style={{ margin: 0, fontSize: '1.4rem' }}>
                {room.phase === 'removed'
                  ? 'You were removed from this room'
                  : 'This session has ended'}
              </h2>
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Your microphone is off and this phone is disconnected.
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-accent"
                  onClick={room.leaveRoom}
                >
                  Join another room
                </button>
                <Link to="/" className="btn-chip">
                  Go to Home
                </Link>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  const talkDisabled =
    room.isClaimingTurn ||
    Boolean(room.otherSpeakerName) ||
    (!speechSupported && !micWanted);

  const talkButtonLabel = room.otherSpeakerName
    ? `${room.otherSpeakerName} is speaking`
    : room.isClaimingTurn
      ? 'Starting...'
      : micWanted
        ? 'Done speaking'
        : 'Tap to talk';

  return (
    <div className="app-viewport">
      <div className="app-column">
        <StatusBar
          title={room.displayName}
          micStatus={micStatus}
          activeSpeakerName={room.otherSpeakerName}
          connectionState={room.connectionState}
          rightSlot={
            <button
              type="button"
              className="btn-chip"
              onClick={room.leaveRoom}
            >
              Leave
            </button>
          }
        />

        <main className="speaker-scroll">
          {(room.error || speech.error || turnNote) && (
            <div className="alert-stack">
              <IosPwaBanner
                forceShow={Boolean(speech.error?.isStandaloneIosHint)}
              />
              {(room.error || speech.error) && (
                <div className="alert-banner alert-banner--error" role="alert">
                  <span>{room.error || speech.error?.message}</span>
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => {
                      room.clearError();
                      speech.clearError();
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              )}
              {turnNote && (
                <div className="alert-banner alert-banner--warn" role="status">
                  <span>{turnNote}</span>
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => setTurnNote(null)}
                  >
                    OK
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="setting-group">
            <label className="setting-row" htmlFor="speaker-lang-select">
              <strong>Language</strong>
              <select
                id="speaker-lang-select"
                className="select-field"
                value={prefs.lang}
                onChange={(e) => prefs.setLang(e.target.value as SpeechLang)}
              >
                {(Object.keys(SPEECH_LANG_LABELS) as SpeechLang[]).map(
                  (codeKey) => (
                    <option key={codeKey} value={codeKey}>
                      {SPEECH_LANG_LABELS[codeKey]}
                    </option>
                  )
                )}
              </select>
            </label>
          </div>

          {room.readerReplies.length > 0 && (
            <section
              className="card-solid"
              style={{
                borderColor: 'var(--reply-border)',
                background: 'var(--reply-surface)',
              }}
              aria-label="Replies from Adei"
            >
              <strong style={{ color: 'var(--accent)' }}>
                Adei&apos;s replies
              </strong>
              {room.readerReplies.slice(-3).map((reply) => (
                <p
                  key={reply.id}
                  style={{
                    margin: 0,
                    fontSize: '1.5rem',
                    fontWeight: 700,
                    lineHeight: 1.3,
                  }}
                >
                  {reply.text}
                </p>
              ))}
            </section>
          )}

          <section className="card-solid" aria-label="Live caption preview">
            <strong style={{ color: 'var(--text-secondary)' }}>
              {micWanted ? 'Your turn (live)' : 'Sent captions'}
            </strong>

            {livePreview ? (
              <p
                style={{
                  margin: 0,
                  fontSize: '1.5rem',
                  fontWeight: 600,
                  color: 'var(--accent)',
                }}
              >
                {livePreview}
              </p>
            ) : room.sentHistory.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Tap <strong>Tap to talk</strong> below when you are ready to
                speak. Only one speaker mic is active at a time.
              </p>
            ) : null}

            {room.sentHistory.slice(-4).map((msg) => (
              <p
                key={msg.id}
                style={{
                  margin: 0,
                  fontSize: '1.15rem',
                  lineHeight: 1.4,
                  color: 'var(--text-primary)',
                }}
              >
                {msg.text}
              </p>
            ))}
          </section>
        </main>

        <div className="bottom-dock">
          {keyboardOpen && (
            <ReplyComposer
              placeholder="Type a caption or correction..."
              onSend={(text) => room.sendCaption(text, 'en')}
              onClose={() => setKeyboardOpen(false)}
            />
          )}

          <div className="action-bar glass-bar">
            <button
              type="button"
              className={`btn-primary-pill${
                micWanted ? ' btn-primary-pill--listening' : ''
              }`}
              onClick={() => void handleToggleSpeakerMic()}
              disabled={talkDisabled}
              aria-pressed={micWanted}
            >
              {micWanted ? <PauseIcon /> : <MicIcon />}
              <span>{talkButtonLabel}</span>
            </button>

            <button
              type="button"
              className="btn-dock-tool"
              onClick={() => setKeyboardOpen((prev) => !prev)}
              aria-label="Type a message"
              aria-pressed={keyboardOpen}
            >
              <KeyboardIcon />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
