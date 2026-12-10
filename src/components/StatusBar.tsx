import type { ConnectionState, ReaderMicStatus } from '../types/caption';
import { HelpIcon, SettingsIcon } from './Icons';

interface StatusBarProps {
  title?: string;
  micStatus: ReaderMicStatus;
  activeSpeakerName?: string | null;
  connectionState?: ConnectionState;
  onOpenGuide?: () => void;
  onOpenSettings?: () => void;
  rightSlot?: React.ReactNode;
}

function getSingleStatusPill(
  micStatus: ReaderMicStatus,
  activeSpeakerName: string | null | undefined,
  connectionState: ConnectionState
): { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'neutral' } {
  if (connectionState === 'disconnected' || connectionState === 'reconnecting') {
    return { label: 'Disconnected', tone: 'red' };
  }
  if (activeSpeakerName) {
    return { label: `${activeSpeakerName} is speaking`, tone: 'blue' };
  }
  if (micStatus === 'listening' || micStatus === 'restarting') {
    return { label: 'Listening', tone: 'green' };
  }
  if (micStatus === 'resume_required') {
    return { label: 'Tap to resume', tone: 'blue' };
  }
  if (micStatus === 'ready') {
    return { label: 'Ready', tone: 'neutral' };
  }
  return { label: 'Paused', tone: 'amber' };
}

export function StatusBar({
  title = "Adei's TalkText",
  micStatus,
  activeSpeakerName = null,
  connectionState = 'idle',
  onOpenGuide,
  onOpenSettings,
  rightSlot,
}: StatusBarProps) {
  const pill = getSingleStatusPill(
    micStatus,
    activeSpeakerName,
    connectionState
  );

  return (
    <div className="top-bar-wrap">
      <header className="top-bar">
        <div className="top-bar-pill glass-bar glass-bar--top">
          <h1 className="brand-title">{title}</h1>
          <span
            className={`status-pill status-pill--${pill.tone}`}
            role="status"
            aria-live="polite"
          >
            <span className="status-dot" aria-hidden="true" />
            {pill.label}
          </span>
        </div>

        {rightSlot ? (
          <div className="top-bar-right-slot glass-bar glass-bar--top">
            {rightSlot}
          </div>
        ) : onOpenGuide || onOpenSettings ? (
          <div className="top-bar-actions">
            {onOpenGuide && (
              <button
                type="button"
                className="icon-btn glass-bar glass-bar--top glass-circle"
                onClick={onOpenGuide}
                aria-label="Open user guide"
              >
                <HelpIcon />
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                className="icon-btn glass-bar glass-bar--top glass-circle"
                onClick={onOpenSettings}
                aria-label="Open settings"
              >
                <SettingsIcon />
              </button>
            )}
          </div>
        ) : null}
      </header>
    </div>
  );
}
