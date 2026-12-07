import { useCallback, useEffect, useRef, useState } from 'react';
import { AddPhoneDrawer } from '../components/AddPhoneDrawer';
import { CaptionFeed } from '../components/CaptionFeed';
import {
  KeyboardIcon,
  MicIcon,
  PauseIcon,
  PhonePlusIcon,
  StopCircleIcon,
} from '../components/Icons';
import { IosPwaBanner } from '../components/IosPwaBanner';
import { ReplyComposer } from '../components/ReplyComposer';
import { SettingsSheet } from '../components/SettingsSheet';
import { StatusBar } from '../components/StatusBar';
import { usePreferences } from '../hooks/usePreferences';
import { useReaderRoom } from '../hooks/useReaderRoom';
import { isSpeechRecognitionSupported, vibrateNewCaption } from '../lib/device';
import { useSpeechRecognition } from '../lib/speech';
import { useWakeLock } from '../lib/wakeLock';
import type {
  ActiveTurn,
  CaptionItem,
  ReaderMicStatus,
  SpeechLang,
} from '../types/caption';

export function ReaderPage() {
  const prefs = usePreferences();
  const [captions, setCaptions] = useState<CaptionItem[]>([]);
  const [localInterim, setLocalInterim] = useState('');
  const [userWantedMic, setUserWantedMic] = useState(false);
  const [hasStartedOnce, setHasStartedOnce] = useState(false);
  const [pausedForSpeaker, setPausedForSpeaker] = useState(false);
  const [resumeRequired, setResumeRequired] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const speechSupported = isSpeechRecognitionSupported();
  const userWantedMicRef = useRef(userWantedMic);
  userWantedMicRef.current = userWantedMic;

  const handleLocalFinal = useCallback((text: string, finalLang: SpeechLang) => {
    setLocalInterim('');
    const item: CaptionItem = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderName: 'Nearby',
      isLocal: true,
      text,
      lang: finalLang,
      createdAt: new Date().toISOString(),
    };
    setCaptions((prev) => [...prev, item]);
    vibrateNewCaption();
  }, []);

  const speech = useSpeechRecognition({
    lang: prefs.lang,
    onInterim: setLocalInterim,
    onFinal: handleLocalFinal,
  });

  const handleNewRemoteCaption = useCallback((caption: CaptionItem) => {
    setCaptions((prev) => [...prev, caption]);
    vibrateNewCaption();
  }, []);

  const handleActiveTurnChange = useCallback(
    (turn: ActiveTurn | null) => {
      if (turn) {
        setPausedForSpeaker(true);
        setResumeRequired(false);
        speech.stop();
        setLocalInterim('');
      } else {
        setPausedForSpeaker(false);
        if (userWantedMicRef.current) {
          const started = speech.start();
          if (!started) {
            setResumeRequired(true);
          }
        }
      }
    },
    [speech]
  );

  const readerRoom = useReaderRoom({
    onNewRemoteCaption: handleNewRemoteCaption,
    onActiveTurnChange: handleActiveTurnChange,
  });

  useWakeLock(userWantedMic || Boolean(readerRoom.room));

  useEffect(() => {
    if (speech.state === 'listening') {
      setHasStartedOnce(true);
    }
  }, [speech.state]);

  useEffect(() => {
    if (speech.state === 'error' || speech.error?.fatal) {
      setUserWantedMic(false);
      setResumeRequired(false);
    }
  }, [speech.error?.fatal, speech.state]);

  const handleToggleMic = () => {
    if (resumeRequired) {
      setResumeRequired(false);
      const started = speech.start();
      setUserWantedMic(started);
      if (started) setHasStartedOnce(true);
      return;
    }

    if (userWantedMic) {
      setUserWantedMic(false);
      setHasStartedOnce(true);
      setResumeRequired(false);
      speech.stop();
      setLocalInterim('');
      return;
    }

    if (pausedForSpeaker) {
      setUserWantedMic(true);
      setHasStartedOnce(true);
      return;
    }

    const started = speech.start();
    setUserWantedMic(started);
    if (started) setHasStartedOnce(true);
  };

  const handleOpenAddPhone = () => {
    setDrawerOpen(true);
    if (!readerRoom.room && !readerRoom.isCreating) {
      void readerRoom.startRoom();
    }
  };

  const handleSendReply = async (text: string) => {
    const newReply: CaptionItem = {
      id: `reply-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      senderName: 'You (typed)',
      isReaderReply: true,
      isLocal: true,
      text,
      lang: 'en',
      createdAt: new Date().toISOString(),
    };
    setCaptions((prev) => [...prev, newReply]);

    if (readerRoom.room) {
      try {
        await readerRoom.sendReaderReplyToRoom(text, 'en');
      } catch {
        // Reply stays visible locally if offline
      }
    }
  };

  const isListeningActive =
    userWantedMic &&
    !pausedForSpeaker &&
    !resumeRequired &&
    (speech.state === 'listening' || speech.state === 'restarting') &&
    !speech.error?.fatal;

  const micStatus: ReaderMicStatus = (() => {
    if (pausedForSpeaker) return 'paused_for_speaker';
    if (resumeRequired) return 'resume_required';
    if (isListeningActive) return 'listening';
    if (!speechSupported || speech.state === 'error' || speech.error?.fatal) {
      return hasStartedOnce ? 'error' : 'ready';
    }
    return hasStartedOnce ? 'idle' : 'ready';
  })();

  const approvedCount = readerRoom.members.filter(
    (m) => m.status === 'approved'
  ).length;
  const pendingCount = readerRoom.members.filter(
    (m) => m.status === 'pending'
  ).length;
  const badgeCount = pendingCount > 0 ? pendingCount : approvedCount;

  const primaryButtonText = isListeningActive
    ? 'Pause'
    : resumeRequired || hasStartedOnce
      ? 'Resume'
      : 'Start';

  return (
    <div className="app-viewport">
      <div className="app-column">
        <StatusBar
          micStatus={micStatus}
          activeSpeakerName={readerRoom.activeTurn?.speakerName ?? null}
          connectionState={readerRoom.connectionState}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        {(speech.error || !speechSupported) && (
          <div className="alert-stack">
            <IosPwaBanner
              forceShow={Boolean(speech.error?.isStandaloneIosHint)}
            />

            {!speechSupported && (
              <div className="alert-banner alert-banner--warn" role="alert">
                <span>
                  Voice captions are unsupported in this browser. Tap the
                  keyboard icon to type, or open in Safari/Chrome.
                </span>
              </div>
            )}

            {speech.error && (
              <div className="alert-banner alert-banner--error" role="alert">
                <span>{speech.error.message}</span>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={speech.clearError}
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        <CaptionFeed
          captions={captions}
          localInterim={pausedForSpeaker ? '' : localInterim}
          remoteInterims={readerRoom.remoteInterims}
          fontSize={prefs.fontSize}
          isRoomActive={Boolean(readerRoom.room)}
          keyboardOpen={keyboardOpen}
        />

        <div className="bottom-dock">
          {readerRoom.activeTurn && (
            <div className="floating-pill-row">
              <button
                type="button"
                className="floating-pill-btn glass-bar"
                onClick={() => void readerRoom.endCurrentTurn()}
              >
                <StopCircleIcon />
                <span>End {readerRoom.activeTurn.speakerName}&apos;s turn</span>
              </button>
            </div>
          )}

          {keyboardOpen && (
            <ReplyComposer
              placeholder="Type to show or reply..."
              onSend={handleSendReply}
              onClose={() => setKeyboardOpen(false)}
            />
          )}

          <div className="action-bar glass-bar">
            <button
              type="button"
              className={`btn-primary-pill${
                isListeningActive ? ' btn-primary-pill--listening' : ''
              }`}
              onClick={handleToggleMic}
              disabled={!speechSupported && !userWantedMic}
              aria-pressed={isListeningActive}
            >
              {isListeningActive ? <PauseIcon /> : <MicIcon />}
              <span>{primaryButtonText}</span>
            </button>

            <button
              type="button"
              className="btn-dock-tool"
              onClick={() => setKeyboardOpen((prev) => !prev)}
              aria-pressed={keyboardOpen}
            >
              <KeyboardIcon />
              <span className="dock-tool-label">Type</span>
            </button>

            <button
              type="button"
              className="btn-dock-tool"
              onClick={handleOpenAddPhone}
            >
              <PhonePlusIcon />
              <span className="dock-tool-label">Add phone</span>
              {badgeCount > 0 && (
                <span
                  className={`dock-badge${
                    pendingCount > 0 ? ' dock-badge--pending' : ''
                  }`}
                >
                  {badgeCount}
                </span>
              )}
            </button>
          </div>
        </div>

        <SettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          fontSize={prefs.fontSize}
          onChangeFontSize={prefs.setFontSize}
          lang={prefs.lang}
          onChangeLang={prefs.setLang}
          theme={prefs.theme}
          onChangeTheme={prefs.setTheme}
          reduceTransparency={prefs.reduceTransparency}
          onChangeReduceTransparency={prefs.setReduceTransparency}
          onClearCaptions={() => setCaptions([])}
          hasCaptions={captions.length > 0}
        />

        <AddPhoneDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          room={readerRoom.room}
          members={readerRoom.members}
          activeTurn={readerRoom.activeTurn}
          isCreating={readerRoom.isCreating}
          roomError={readerRoom.roomError}
          onRetryCreate={() => void readerRoom.startRoom()}
          onApprove={(uid) => void readerRoom.approveMember(uid)}
          onRemove={(uid) => void readerRoom.removeMember(uid)}
          onEndTurn={() => void readerRoom.endCurrentTurn()}
          onEndRoom={() => void readerRoom.endActiveRoom()}
        />
      </div>
    </div>
  );
}
