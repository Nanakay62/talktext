import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  MAX_CAPTION_SIZE,
  MIN_CAPTION_SIZE,
  STEP_CAPTION_SIZE,
} from '../hooks/usePreferences';
import { parseWordFixesText, serializeWordFixes } from '../lib/localData';
import {
  SPEECH_LANG_LABELS,
  type SpeechEnginePreference,
  type SpeechLang,
  type ThemePreference,
  type WordFix,
} from '../types/caption';
import {
  CloseIcon,
  DownloadIcon,
  EditIcon,
  HelpIcon,
  PlusIcon,
  TrashIcon,
  UploadIcon,
} from './Icons';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenGuide?: () => void;
  fontSize: number;
  onChangeFontSize: (size: number) => void;
  lang: SpeechLang;
  onChangeLang: (lang: SpeechLang) => void;
  speechEngine: SpeechEnginePreference;
  onChangeSpeechEngine: (next: SpeechEnginePreference) => void;
  cloudAvailable: boolean;
  cloudProviders: string[];
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  reduceTransparency: boolean;
  onChangeReduceTransparency: (next: boolean) => void;
  nameAlertEnabled: boolean;
  onChangeNameAlertEnabled: (next: boolean) => void;
  alertNamesText: string;
  onChangeAlertNamesText: (next: string) => void;
  wordFixes: WordFix[];
  onAddOrUpdateWordFix: (wrong: string, correct: string, editId?: string) => void;
  onDeleteWordFix: (id: string) => void;
  onImportWordFixes: (entries: Array<{ wrong: string; correct: string }>) => number;
  hasCaptions: boolean;
  onClearCaptions: () => void;
  savedPhraseCount: number;
  onDeleteAllSavedPhrases: () => void;
  onClearEverything: () => void;
}

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

type ConfirmKind =
  | null
  | 'clear_captions'
  | 'delete_phrases'
  | 'clear_everything';

export function SettingsSheet({
  open,
  onClose,
  onOpenGuide,
  fontSize,
  onChangeFontSize,
  lang,
  onChangeLang,
  speechEngine,
  onChangeSpeechEngine,
  cloudAvailable,
  cloudProviders,
  theme,
  onChangeTheme,
  reduceTransparency,
  onChangeReduceTransparency,
  nameAlertEnabled,
  onChangeNameAlertEnabled,
  alertNamesText,
  onChangeAlertNamesText,
  wordFixes,
  onAddOrUpdateWordFix,
  onDeleteWordFix,
  onImportWordFixes,
  hasCaptions,
  onClearCaptions,
  savedPhraseCount,
  onDeleteAllSavedPhrases,
  onClearEverything,
}: SettingsSheetProps) {
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null);
  const [editingFixId, setEditingFixId] = useState<string | null>(null);
  const [fixWrong, setFixWrong] = useState('');
  const [fixCorrect, setFixCorrect] = useState('');
  const [addingFix, setAddingFix] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmKind(null);
      setEditingFixId(null);
      setAddingFix(false);
      setFixWrong('');
      setFixCorrect('');
      setImportNote(null);
    }
  }, [open]);

  if (!open) return null;

  const startEditFix = (fix: WordFix) => {
    setAddingFix(false);
    setEditingFixId(fix.id);
    setFixWrong(fix.wrong);
    setFixCorrect(fix.correct);
  };

  const startAddFix = () => {
    setEditingFixId(null);
    setAddingFix(true);
    setFixWrong('');
    setFixCorrect('');
  };

  const saveFixForm = () => {
    const w = fixWrong.trim();
    const c = fixCorrect.trim();
    if (!w || !c) return;
    onAddOrUpdateWordFix(w, c, editingFixId ?? undefined);
    setEditingFixId(null);
    setAddingFix(false);
    setFixWrong('');
    setFixCorrect('');
  };

  const handleExportFixes = () => {
    const content = serializeWordFixes(wordFixes);
    const blob = new Blob([content || '# No word fixes yet\n'], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'talktext-word-fixes.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseWordFixesText(text);
      if (parsed.length === 0) {
        setImportNote('No fixes found. Use "wrong -> correct" per line.');
        return;
      }
      const added = onImportWordFixes(parsed);
      setImportNote(`Imported ${added} word ${added === 1 ? 'fix' : 'fixes'}.`);
    } catch {
      setImportNote('Could not read that file.');
    }
  };

  return (
    <div
      className="sheet-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel glass-sheet">
        <div className="sheet-header">
          <h2 className="sheet-title">Settings</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <CloseIcon />
          </button>
        </div>

        {onOpenGuide && (
          <div className="setting-group">
            <div className="setting-row">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <strong>User guide</strong>
                <span
                  style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}
                >
                  New here? Step-by-step guide in plain words.
                </span>
              </div>
              <button
                type="button"
                className="btn-chip"
                onClick={onOpenGuide}
              >
                <HelpIcon />
                <span>Open guide</span>
              </button>
            </div>
          </div>
        )}

        <div className="setting-group">
          <div className="setting-row">
            <strong>Text size</strong>
            <span>{fontSize}px</span>
          </div>
          <div className="setting-row">
            <button
              type="button"
              className="btn-chip"
              style={{ flex: 1 }}
              onClick={() =>
                onChangeFontSize(
                  Math.max(MIN_CAPTION_SIZE, fontSize - STEP_CAPTION_SIZE)
                )
              }
              disabled={fontSize <= MIN_CAPTION_SIZE}
              aria-label="Decrease text size"
            >
              A−
            </button>
            <button
              type="button"
              className="btn-chip"
              style={{ flex: 1 }}
              onClick={() =>
                onChangeFontSize(
                  Math.min(MAX_CAPTION_SIZE, fontSize + STEP_CAPTION_SIZE)
                )
              }
              disabled={fontSize >= MAX_CAPTION_SIZE}
              aria-label="Increase text size"
            >
              A+
            </button>
          </div>
        </div>

        <div className="setting-group">
          <label className="setting-row" htmlFor="settings-lang-select">
            <strong>Language</strong>
            <select
              id="settings-lang-select"
              className="select-field"
              value={lang}
              onChange={(e) => onChangeLang(e.target.value as SpeechLang)}
            >
              {(Object.keys(SPEECH_LANG_LABELS) as SpeechLang[]).map((code) => (
                <option key={code} value={code}>
                  {SPEECH_LANG_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="setting-group">
          <strong>Caption engine</strong>
          <div
            className="segmented segmented--two"
            role="group"
            aria-label="Caption engine"
          >
            <button
              type="button"
              className={`btn-chip${
                speechEngine === 'auto' ? ' btn-chip--active' : ''
              }`}
              onClick={() => onChangeSpeechEngine('auto')}
              aria-pressed={speechEngine === 'auto'}
            >
              Auto (Live AI)
            </button>
            <button
              type="button"
              className={`btn-chip${
                speechEngine === 'browser' ? ' btn-chip--active' : ''
              }`}
              onClick={() => onChangeSpeechEngine('browser')}
              aria-pressed={speechEngine === 'browser'}
            >
              Browser only
            </button>
          </div>
          <span style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            {speechEngine === 'browser'
              ? 'Using built-in device speech recognition.'
              : cloudAvailable
                ? `${cloudProviders.includes('deepgram') ? 'Live AI active' : 'Whisper AI active'} (${cloudProviders
                    .map((p) =>
                      p === 'deepgram'
                        ? 'Deepgram Nova-3'
                        : p === 'groq'
                          ? 'Groq Whisper'
                          : 'Cloudflare'
                    )
                    .join(' + ')}). ${
                    cloudProviders.includes('deepgram')
                      ? 'Words appear as you speak and fall back offline.'
                      : 'Automatically falls back to browser offline.'
                  }`
                : 'Uses built-in browser speech until Deepgram, Groq, or Cloudflare keys are added in Vercel.'}
          </span>
        </div>

        <div className="setting-group">
          <strong>Appearance</strong>
          <div className="segmented" role="group" aria-label="Theme">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`btn-chip${
                  theme === opt.value ? ' btn-chip--active' : ''
                }`}
                onClick={() => onChangeTheme(opt.value)}
                aria-pressed={theme === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="setting-row" style={{ marginTop: 8 }}>
            <span>Reduce transparency</span>
            <button
              type="button"
              role="switch"
              aria-checked={reduceTransparency}
              aria-label="Reduce transparency"
              className="switch-btn"
              onClick={() => onChangeReduceTransparency(!reduceTransparency)}
            >
              {reduceTransparency ? 'On' : 'Off'}
            </button>
          </div>
        </div>

        <div className="setting-group">
          <div className="setting-row">
            <strong>Name alert</strong>
            <button
              type="button"
              role="switch"
              aria-checked={nameAlertEnabled}
              aria-label="Name alert"
              className="switch-btn"
              onClick={() => onChangeNameAlertEnabled(!nameAlertEnabled)}
            >
              {nameAlertEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <label className="field-label" htmlFor="settings-alert-names">
            <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>
              Your name and nicknames (comma separated)
            </span>
            <input
              id="settings-alert-names"
              type="text"
              className="text-input"
              placeholder="e.g. Adei, Adjoa"
              value={alertNamesText}
              onChange={(e) => onChangeAlertNamesText(e.target.value)}
              maxLength={200}
            />
          </label>
        </div>

        <div className="setting-group">
          <div className="setting-row">
            <strong>Word fixes ({wordFixes.length})</strong>
            <button
              type="button"
              className="btn-chip"
              onClick={startAddFix}
            >
              <PlusIcon />
              <span>Add</span>
            </button>
          </div>

          {(addingFix || editingFixId) && (
            <div className="fix-editor">
              <input
                type="text"
                className="text-input"
                placeholder="Wrong word"
                aria-label="Wrong word"
                value={fixWrong}
                onChange={(e) => setFixWrong(e.target.value)}
                maxLength={80}
              />
              <input
                type="text"
                className="text-input"
                placeholder="Correct word or phrase"
                aria-label="Correct word or phrase"
                value={fixCorrect}
                onChange={(e) => setFixCorrect(e.target.value)}
                maxLength={120}
              />
              <div className="setting-row">
                <button
                  type="button"
                  className="btn-accent"
                  style={{ flex: 1 }}
                  disabled={!fixWrong.trim() || !fixCorrect.trim()}
                  onClick={saveFixForm}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  style={{ flex: 1 }}
                  onClick={() => {
                    setAddingFix(false);
                    setEditingFixId(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {wordFixes.length > 0 && (
            <div className="saved-phrase-list">
              {wordFixes.map((fix) => (
                <div key={fix.id} className="saved-phrase-row">
                  <span className="fix-pair-label">
                    {fix.wrong} → <strong>{fix.correct}</strong>
                  </span>
                  <div className="saved-phrase-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => startEditFix(fix)}
                      aria-label={`Edit fix ${fix.wrong}`}
                    >
                      <EditIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-btn btn-icon-danger"
                      onClick={() => onDeleteWordFix(fix.id)}
                      aria-label={`Delete fix ${fix.wrong}`}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="setting-row">
            <button
              type="button"
              className="btn-chip"
              style={{ flex: 1 }}
              onClick={handleExportFixes}
              disabled={wordFixes.length === 0}
            >
              <DownloadIcon />
              <span>Export</span>
            </button>
            <button
              type="button"
              className="btn-chip"
              style={{ flex: 1 }}
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadIcon />
              <span>Import</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,text/plain"
              className="visually-hidden"
              aria-label="Import word fixes file"
              onChange={(e) => void handleImportFile(e)}
            />
          </div>

          {importNote && (
            <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              {importNote}
            </span>
          )}
        </div>

        <div className="setting-group">
          <strong>Clear &amp; privacy</strong>

          {confirmKind === 'clear_captions' ? (
            <div className="confirm-box">
              <span>Clear all captions?</span>
              <div className="setting-row">
                <button
                  type="button"
                  className="btn-danger"
                  style={{ flex: 1 }}
                  onClick={() => {
                    onClearCaptions();
                    setConfirmKind(null);
                    onClose();
                  }}
                >
                  Clear
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  style={{ flex: 1 }}
                  onClick={() => setConfirmKind(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-danger"
              disabled={!hasCaptions}
              onClick={() => setConfirmKind('clear_captions')}
            >
              Clear captions
            </button>
          )}

          {confirmKind === 'delete_phrases' ? (
            <div className="confirm-box">
              <span>Delete all saved phrases?</span>
              <div className="setting-row">
                <button
                  type="button"
                  className="btn-danger"
                  style={{ flex: 1 }}
                  onClick={() => {
                    onDeleteAllSavedPhrases();
                    setConfirmKind(null);
                  }}
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  style={{ flex: 1 }}
                  onClick={() => setConfirmKind(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-chip"
              disabled={savedPhraseCount === 0}
              onClick={() => setConfirmKind('delete_phrases')}
            >
              Delete all saved phrases
            </button>
          )}

          {confirmKind === 'clear_everything' ? (
            <div className="confirm-box">
              <span>
                Clear captions, saved phrases, word fixes, and your name list
                from this phone? This cannot be undone.
              </span>
              <div className="setting-row">
                <button
                  type="button"
                  className="btn-danger"
                  style={{ flex: 1 }}
                  onClick={() => {
                    onClearEverything();
                    setConfirmKind(null);
                    onClose();
                  }}
                >
                  Clear everything
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  style={{ flex: 1 }}
                  onClick={() => setConfirmKind(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-danger"
              onClick={() => setConfirmKind('clear_everything')}
            >
              Clear everything on this phone
            </button>
          )}

          <Link
            to="/join"
            className="btn-chip"
            style={{ justifyContent: 'center', textDecoration: 'none' }}
            onClick={onClose}
          >
            Join as speaker
          </Link>
        </div>
      </div>
    </div>
  );
}
