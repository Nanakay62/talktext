import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AddPhoneDrawer } from '../components/AddPhoneDrawer';
import { CaptionFeed } from '../components/CaptionFeed';
import {
  CloseIcon,
  KeyboardIcon,
  MicIcon,
  PauseIcon,
  PhonePlusIcon,
  StopCircleIcon,
  UndoIcon,
} from '../components/Icons';
import { IosPwaBanner } from '../components/IosPwaBanner';
import { SettingsSheet } from '../components/SettingsSheet';
import { ShowSpeakerOverlay } from '../components/ShowSpeakerOverlay';
import { StatusBar } from '../components/StatusBar';
import { TypeReplySheet } from '../components/TypeReplySheet';
import { UserGuideSheet } from '../components/UserGuideSheet';
import { usePreferences } from '../hooks/usePreferences';
import { useReaderRoom } from '../hooks/useReaderRoom';
import {
  isSpeechRecognitionSupported,
  vibrateNameAlert,
  vibrateNewCaption,
} from '../lib/device';
import { formatCaptionSentence } from '../lib/sentenceFormatter';
import {
  applyWordFixes,
  clearAllPhoneData,
  clearCaptionHistoryStorage,
  containsAlertName,
  loadAlertNamesText,
  loadNameAlertEnabled,
  loadSavedPhrases,
  loadWordFixes,
  makeLocalId,
  parseAlertNames,
  saveAlertNamesText,
  saveNameAlertEnabled,
  saveSavedPhrases,
  saveWordFixes,
} from '../lib/localData';
import { useSpeechRecognition } from '../lib/speech';
import { useWakeLock } from '../lib/wakeLock';
import type {
  ActiveTurn,
  CaptionItem,
  ReaderMicStatus,
  SavedPhrase,
  SpeechLang,
  WordFix,
} from '../types/caption';

interface WordFixTarget {
  captionId: string;
  initialWrong: string;
}

export function ReaderPage() {
  const prefs = usePreferences();

  // Ephemeral captions: never persisted to localStorage on close
  const [captions, setCaptions] = useState<CaptionItem[]>([]);
  const [localInterim, setLocalInterim] = useState('');
  const [userWantedMic, setUserWantedMic] = useState(false);
  const [hasStartedOnce, setHasStartedOnce] = useState(false);
  const [pausedForSpeaker, setPausedForSpeaker] = useState(false);
  const [resumeRequired, setResumeRequired] = useState(false);

  // Local-only saved state
  const [savedPhrases, setSavedPhrases] = useState<SavedPhrase[]>(loadSavedPhrases);
  const [wordFixes, setWordFixes] = useState<WordFix[]>(loadWordFixes);
  const [nameAlertEnabled, setNameAlertEnabled] = useState<boolean>(
    loadNameAlertEnabled
  );
  const [alertNamesText, setAlertNamesText] = useState<string>(loadAlertNamesText);

  // Sheets, overlays & transient UI states
  const [typeSheetOpen, setTypeSheetOpen] = useState(false);
  const [typeDraft, setTypeDraft] = useState('');
  const [shownText, setShownText] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [nameAlertBanner, setNameAlertBanner] = useState(false);
  const [undoClearedCaptions, setUndoClearedCaptions] = useState<
    CaptionItem[] | null
  >(null);

  // Word fix popup state
  const [wordFixTarget, setWordFixTarget] = useState<WordFixTarget | null>(null);
  const [fixWrongInput, setFixWrongInput] = useState('');
  const [fixCorrectInput, setFixCorrectInput] = useState('');

  const userWantedMicRef = useRef(userWantedMic);
  userWantedMicRef.current = userWantedMic;

  const wordFixesRef = useRef(wordFixes);
  wordFixesRef.current = wordFixes;

  const nameAlertEnabledRef = useRef(nameAlertEnabled);
  nameAlertEnabledRef.current = nameAlertEnabled;

  const alertNamesTextRef = useRef(alertNamesText);
  alertNamesTextRef.current = alertNamesText;

  const nameBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    saveSavedPhrases(savedPhrases);
  }, [savedPhrases]);

  useEffect(() => {
    saveWordFixes(wordFixes);
  }, [wordFixes]);

  useEffect(() => {
    saveNameAlertEnabled(nameAlertEnabled);
  }, [nameAlertEnabled]);

  useEffect(() => {
    saveAlertNamesText(alertNamesText);
  }, [alertNamesText]);

  useEffect(() => {
    return () => {
      if (nameBannerTimerRef.current) clearTimeout(nameBannerTimerRef.current);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const triggerNameAlertIfMatched = useCallback((text: string): boolean => {
    if (!nameAlertEnabledRef.current) return false;
    const names = parseAlertNames(alertNamesTextRef.current);
    if (names.length === 0) return false;
    const matched = containsAlertName(text, names);
    if (!matched) return false;

    setNameAlertBanner(true);
    if (nameBannerTimerRef.current) clearTimeout(nameBannerTimerRef.current);
    nameBannerTimerRef.current = setTimeout(() => {
      setNameAlertBanner(false);
    }, 3000);
    vibrateNameAlert();
    return true;
  }, []);

  const handleLocalFinal = useCallback(
    (rawText: string, finalLang: SpeechLang) => {
      setLocalInterim('');
      const fixedText = applyWordFixes(rawText, wordFixesRef.current);
      const formattedText = formatCaptionSentence(fixedText);
      if (!formattedText) return;
      const matchedName = triggerNameAlertIfMatched(formattedText);
      const item: CaptionItem = {
        id: makeLocalId('local'),
        senderName: 'Nearby',
        isLocal: true,
        nameAlertMatched: matchedName,
        text: formattedText,
        lang: finalLang,
        createdAt: new Date().toISOString(),
      };
      setCaptions((prev) => [...prev, item]);
      vibrateNewCaption();
    },
    [triggerNameAlertIfMatched]
  );

  const promptHints = [
    alertNamesText.trim(),
    ...wordFixes.slice(0, 12).map((fix) => fix.correct.trim()),
  ]
    .filter(Boolean)
    .join(', ')
    .slice(0, 180);

  const speech = useSpeechRecognition({
    lang: prefs.lang,
    engine: prefs.speechEngine,
    promptHints,
    onInterim: setLocalInterim,
    onFinal: handleLocalFinal,
  });

  const speechSupported =
    isSpeechRecognitionSupported() ||
    (prefs.speechEngine === 'auto' && speech.cloudAvailable);

  const handleNewRemoteCaption = useCallback(
    (caption: CaptionItem) => {
      const fixedText = applyWordFixes(caption.text, wordFixesRef.current);
      const matchedName = triggerNameAlertIfMatched(fixedText);
      setCaptions((prev) => [
        ...prev,
        { ...caption, text: fixedText, nameAlertMatched: matchedName },
      ]);
      vibrateNewCaption();
    },
    [triggerNameAlertIfMatched]
  );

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

  // Quick replies CRUD
  const handleAddPhrase = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSavedPhrases((prev) => {
      if (prev.some((p) => p.text.toLowerCase() === trimmed.toLowerCase())) {
        return prev;
      }
      return [...prev, { id: makeLocalId('phrase'), text: trimmed }];
    });
  };

  const handleEditPhrase = (id: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSavedPhrases((prev) =>
      prev.map((p) => (p.id === id ? { ...p, text: trimmed } : p))
    );
  };

  const handleDeletePhrase = (id: string) => {
    setSavedPhrases((prev) => prev.filter((p) => p.id !== id));
  };

  const handleDeleteAllSavedPhrases = () => {
    setSavedPhrases([]);
  };

  // Show full-screen to speaker (and forward to room if extra phones connected)
  const handleShowToSpeaker = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setTypeSheetOpen(false);
    setShownText(trimmed);

    if (readerRoom.room) {
      void readerRoom.sendReaderReplyToRoom(trimmed, 'en').catch(() => {});
    }
  };

  const handleClearShownText = () => {
    setShownText(null);
    setTypeDraft('');
    setTypeSheetOpen(true);
  };

  // Word fixes CRUD + popup
  const handleOpenWordFix = (captionId: string, word: string) => {
    setWordFixTarget({ captionId, initialWrong: word });
    setFixWrongInput(word);
    setFixCorrectInput('');
  };

  const handleAddOrUpdateWordFix = (
    wrong: string,
    correct: string,
    editId?: string
  ) => {
    const cleanWrong = wrong.trim();
    const cleanCorrect = correct.trim();
    if (!cleanWrong || !cleanCorrect) return;

    setWordFixes((prev) => {
      if (editId) {
        return prev.map((f) =>
          f.id === editId
            ? { ...f, wrong: cleanWrong, correct: cleanCorrect }
            : f
        );
      }
      const existing = prev.find(
        (f) => f.wrong.toLowerCase() === cleanWrong.toLowerCase()
      );
      if (existing) {
        return prev.map((f) =>
          f.id === existing.id ? { ...f, correct: cleanCorrect } : f
        );
      }
      return [
        ...prev,
        { id: makeLocalId('fix'), wrong: cleanWrong, correct: cleanCorrect },
      ];
    });
  };

  const handleSaveWordFixPopup = (e: FormEvent) => {
    e.preventDefault();
    if (!wordFixTarget) return;
    const cleanWrong = fixWrongInput.trim();
    const cleanCorrect = fixCorrectInput.trim();
    if (!cleanWrong || !cleanCorrect) return;

    const newFix: WordFix = {
      id: makeLocalId('fix'),
      wrong: cleanWrong,
      correct: cleanCorrect,
    };
    handleAddOrUpdateWordFix(cleanWrong, cleanCorrect);

    setCaptions((prev) =>
      prev.map((c) =>
        c.id === wordFixTarget.captionId
          ? { ...c, text: applyWordFixes(c.text, [newFix]) }
          : c
      )
    );

    setWordFixTarget(null);
    setFixWrongInput('');
    setFixCorrectInput('');
  };

  const handleDeleteWordFix = (id: string) => {
    setWordFixes((prev) => prev.filter((f) => f.id !== id));
  };

  const handleImportWordFixes = (
    entries: Array<{ wrong: string; correct: string }>
  ): number => {
    let addedCount = 0;
    setWordFixes((prev) => {
      const next = [...prev];
      for (const entry of entries) {
        const idx = next.findIndex(
          (f) => f.wrong.toLowerCase() === entry.wrong.toLowerCase()
        );
        if (idx >= 0) {
          next[idx] = { ...next[idx], correct: entry.correct };
        } else {
          next.push({
            id: makeLocalId('fix'),
            wrong: entry.wrong,
            correct: entry.correct,
          });
          addedCount += 1;
        }
      }
      return next;
    });
    return addedCount;
  };

  // Clear captions (never interrupts mic) + 5s Undo
  const handleClearCaptions = () => {
    const snapshot = captions;
    setCaptions([]);
    clearCaptionHistoryStorage();

    if (snapshot.length > 0) {
      setUndoClearedCaptions(snapshot);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      undoTimerRef.current = setTimeout(() => {
        setUndoClearedCaptions(null);
      }, 5000);
    }
  };

  const handleUndoClearCaptions = () => {
    if (!undoClearedCaptions) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    const restored = undoClearedCaptions;
    setUndoClearedCaptions(null);
    setCaptions((prev) => [...restored, ...prev]);
  };

  const handleDeleteCaption = (captionId: string) => {
    setCaptions((prev) => prev.filter((c) => c.id !== captionId));
  };

  // Clear everything on this phone (no undo)
  const handleClearEverything = () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    if (nameBannerTimerRef.current) clearTimeout(nameBannerTimerRef.current);
    setUndoClearedCaptions(null);
    setNameAlertBanner(false);
    setCaptions([]);
    setSavedPhrases([]);
    setWordFixes([]);
    setAlertNamesText('');
    setNameAlertEnabled(false);
    setTypeDraft('');
    setShownText(null);
    setWordFixTarget(null);
    clearAllPhoneData();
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
          onOpenGuide={() => setGuideOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <CaptionFeed
          captions={captions}
          localInterim={pausedForSpeaker ? '' : localInterim}
          remoteInterims={readerRoom.remoteInterims}
          fontSize={prefs.fontSize}
          isRoomActive={Boolean(readerRoom.room)}
          onTapWord={handleOpenWordFix}
          onDeleteCaption={handleDeleteCaption}
          onShowReply={(text) => setShownText(text)}
          topSlot={
            speech.error || !speechSupported || nameAlertBanner ? (
              <div className="alert-stack">
                {nameAlertBanner && (
                  <div
                    className="alert-banner alert-banner--name"
                    role="status"
                    aria-live="assertive"
                  >
                    <span>Someone said your name</span>
                    <button
                      type="button"
                      className="btn-chip"
                      onClick={() => setNameAlertBanner(false)}
                    >
                      OK
                    </button>
                  </div>
                )}

                <IosPwaBanner
                  forceShow={Boolean(speech.error?.isStandaloneIosHint)}
                />

                {!speechSupported && (
                  <div className="alert-banner alert-banner--warn" role="alert">
                    <span>
                      Voice captions are unsupported in this browser. Tap Type
                      to show text, or open in Safari/Chrome.
                    </span>
                  </div>
                )}

                {speech.error && (
                  <div
                    className="alert-banner alert-banner--error"
                    role="alert"
                  >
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
            ) : null
          }
        />

        <div className="bottom-dock">
          {undoClearedCaptions !== null && (
            <div className="undo-bar glass-bar" role="status" aria-live="polite">
              <span>Captions cleared</span>
              <button
                type="button"
                className="btn-accent"
                onClick={handleUndoClearCaptions}
              >
                <UndoIcon />
                <span>Undo</span>
              </button>
            </div>
          )}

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
              onClick={() => setTypeSheetOpen(true)}
              aria-pressed={typeSheetOpen}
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

        <TypeReplySheet
          open={typeSheetOpen}
          draft={typeDraft}
          onChangeDraft={setTypeDraft}
          savedPhrases={savedPhrases}
          onAddPhrase={handleAddPhrase}
          onEditPhrase={handleEditPhrase}
          onDeletePhrase={handleDeletePhrase}
          onShow={handleShowToSpeaker}
          onClose={() => setTypeSheetOpen(false)}
        />

        <ShowSpeakerOverlay
          text={shownText}
          lang={prefs.lang}
          onClose={() => setShownText(null)}
          onClear={handleClearShownText}
        />

        {wordFixTarget && (
          <div
            className="sheet-scrim"
            role="dialog"
            aria-modal="true"
            aria-label="Fix word"
            onClick={(e) => {
              if (e.target === e.currentTarget) setWordFixTarget(null);
            }}
          >
            <form
              className="sheet-panel glass-sheet"
              style={{ maxWidth: 420 }}
              onSubmit={handleSaveWordFixPopup}
            >
              <div className="sheet-header">
                <h2 className="sheet-title">Fix word</h2>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setWordFixTarget(null)}
                  aria-label="Close fix word"
                >
                  <CloseIcon />
                </button>
              </div>

              <label className="field-label" htmlFor="fix-wrong-input">
                <span>Heard word</span>
                <input
                  id="fix-wrong-input"
                  type="text"
                  className="text-input"
                  value={fixWrongInput}
                  onChange={(e) => setFixWrongInput(e.target.value)}
                  maxLength={80}
                  required
                />
              </label>

              <label className="field-label" htmlFor="fix-correct-input">
                <span>Correct word or phrase</span>
                <input
                  id="fix-correct-input"
                  type="text"
                  className="text-input"
                  placeholder="Type the right spelling..."
                  value={fixCorrectInput}
                  onChange={(e) => setFixCorrectInput(e.target.value)}
                  maxLength={120}
                  autoFocus
                  required
                />
              </label>

              <div className="setting-row">
                <button
                  type="button"
                  className="btn-chip"
                  style={{ flex: 1 }}
                  onClick={() => setWordFixTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-accent"
                  style={{ flex: 1 }}
                  disabled={!fixWrongInput.trim() || !fixCorrectInput.trim()}
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        )}

        <SettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onOpenGuide={() => {
            setSettingsOpen(false);
            setGuideOpen(true);
          }}
          fontSize={prefs.fontSize}
          onChangeFontSize={prefs.setFontSize}
          lang={prefs.lang}
          onChangeLang={prefs.setLang}
          speechEngine={prefs.speechEngine}
          onChangeSpeechEngine={prefs.setSpeechEngine}
          cloudAvailable={speech.cloudAvailable}
          cloudProviders={speech.cloudProviders}
          theme={prefs.theme}
          onChangeTheme={prefs.setTheme}
          reduceTransparency={prefs.reduceTransparency}
          onChangeReduceTransparency={prefs.setReduceTransparency}
          nameAlertEnabled={nameAlertEnabled}
          onChangeNameAlertEnabled={setNameAlertEnabled}
          alertNamesText={alertNamesText}
          onChangeAlertNamesText={setAlertNamesText}
          wordFixes={wordFixes}
          onAddOrUpdateWordFix={handleAddOrUpdateWordFix}
          onDeleteWordFix={handleDeleteWordFix}
          onImportWordFixes={handleImportWordFixes}
          hasCaptions={captions.length > 0}
          onClearCaptions={handleClearCaptions}
          savedPhraseCount={savedPhrases.length}
          onDeleteAllSavedPhrases={handleDeleteAllSavedPhrases}
          onClearEverything={handleClearEverything}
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

        <UserGuideSheet open={guideOpen} onClose={() => setGuideOpen(false)} />
      </div>
    </div>
  );
}
