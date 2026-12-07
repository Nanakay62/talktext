import { Link } from 'react-router-dom';
import {
  MAX_CAPTION_SIZE,
  MIN_CAPTION_SIZE,
  STEP_CAPTION_SIZE,
} from '../hooks/usePreferences';
import {
  SPEECH_LANG_LABELS,
  type SpeechLang,
  type ThemePreference,
} from '../types/caption';
import { CloseIcon } from './Icons';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  fontSize: number;
  onChangeFontSize: (size: number) => void;
  lang: SpeechLang;
  onChangeLang: (lang: SpeechLang) => void;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  reduceTransparency: boolean;
  onChangeReduceTransparency: (next: boolean) => void;
  onClearCaptions: () => void;
  hasCaptions: boolean;
}

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function SettingsSheet({
  open,
  onClose,
  fontSize,
  onChangeFontSize,
  lang,
  onChangeLang,
  theme,
  onChangeTheme,
  reduceTransparency,
  onChangeReduceTransparency,
  onClearCaptions,
  hasCaptions,
}: SettingsSheetProps) {
  if (!open) return null;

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
          <button
            type="button"
            className="btn-danger"
            disabled={!hasCaptions}
            onClick={() => {
              onClearCaptions();
              onClose();
            }}
          >
            Clear captions
          </button>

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
