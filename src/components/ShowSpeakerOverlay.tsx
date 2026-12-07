import { useEffect, useState } from 'react';
import { isSpeechSynthesisSupported } from '../lib/device';
import { useWakeLock } from '../lib/wakeLock';
import type { SpeechLang } from '../types/caption';
import { VolumeIcon } from './Icons';

interface ShowSpeakerOverlayProps {
  text: string | null;
  lang: SpeechLang;
  onClose: () => void;
  onClear: () => void;
}

export function ShowSpeakerOverlay({
  text,
  lang,
  onClose,
  onClear,
}: ShowSpeakerOverlayProps) {
  const [speaking, setSpeaking] = useState(false);
  const canSpeak = isSpeechSynthesisSupported();

  useWakeLock(Boolean(text));

  useEffect(() => {
    setSpeaking(false);
    return () => {
      if (isSpeechSynthesisSupported()) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore synthesis cleanup errors
        }
      }
    };
  }, [text]);

  if (text === null) return null;

  const stopSpeech = () => {
    if (!canSpeak) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore errors
    }
    setSpeaking(false);
  };

  const handleSpeak = () => {
    if (!canSpeak || !text.trim()) return;
    if (speaking) {
      stopSpeech();
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeaking(false);
    }
  };

  return (
    <div
      className="big-card-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Shown to speaker"
      onClick={() => {
        stopSpeech();
        onClose();
      }}
    >
      <div
        className="show-overlay-top"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn-chip"
          onClick={() => {
            stopSpeech();
            onClear();
          }}
        >
          Clear
        </button>

        {canSpeak && (
          <button
            type="button"
            className="btn-accent"
            onClick={handleSpeak}
          >
            <VolumeIcon />
            <span>{speaking ? 'Stop' : 'Speak it'}</span>
          </button>
        )}
      </div>

      <p className="big-card-text">{text}</p>

      <p className="show-overlay-hint">Tap anywhere to close</p>
    </div>
  );
}
