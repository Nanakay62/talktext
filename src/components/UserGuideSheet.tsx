import { useEffect } from 'react';
import { CloseIcon } from './Icons';

interface UserGuideSheetProps {
  open: boolean;
  onClose: () => void;
}

interface GuideStep {
  title: string;
  body: string;
}

const GUIDE_STEPS: GuideStep[] = [
  {
    title: 'Start reading speech',
    body: 'Tap Start at the bottom and allow the mic. Words appear on screen as people talk. Tap Pause anytime to stop listening.',
  },
  {
    title: 'Reply without speaking',
    body: 'Tap Type to pick a quick reply or type your own message. Tap Show for giant screen text, or Speak it to read it out loud. Tap + to save phrases you use often.',
  },
  {
    title: 'Fix a wrong word',
    body: 'Tap any word on the screen, type the right spelling, and tap Save. TalkText will fix that word automatically from then on.',
  },
  {
    title: 'Delete one line or clear all',
    body: 'Press and hold any sentence to delete just that line. To clear everything on screen, open Settings -> Clear captions. You get 5 seconds to tap Undo, and the mic stays on.',
  },
  {
    title: 'Know when someone says your name',
    body: 'Open Settings -> Name alert, turn it On, and type your name or nicknames. Matching lines will flash and show a banner at the top.',
  },
  {
    title: "Connect a friend's phone",
    body: 'Tap Add phone to show a QR code and a 6-digit code. Your friend scans the code, enters their name, and once you tap Approve, what they say appears on your screen.',
  },
  {
    title: 'Make text easier to read',
    body: 'Open Settings (gear button) to make words bigger (A+ / A−), pick Light or Dark mode, switch Auto (Live AI) / Browser only, or turn on Reduce transparency.',
  },
  {
    title: 'Your privacy',
    body: 'No account or sign-in is needed. Captions disappear when you close the app. Use Clear everything on this phone in Settings to erase saved phrases, word fixes, and names.',
  },
];

export function UserGuideSheet({ open, onClose }: UserGuideSheetProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="sheet-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="User guide"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel glass-sheet">
        <div className="sheet-header">
          <h2 className="sheet-title">How to use TalkText</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close user guide"
          >
            <CloseIcon />
          </button>
        </div>

        <p className="guide-intro">
          A quick, plain guide to everything you can do on Adei&apos;s
          TalkText.
        </p>

        <div className="guide-list">
          {GUIDE_STEPS.map((step, index) => (
            <section key={step.title} className="guide-card">
              <div className="guide-card-head">
                <span className="guide-step-badge" aria-hidden="true">
                  {index + 1}
                </span>
                <h3 className="guide-card-title">{step.title}</h3>
              </div>
              <p className="guide-card-body">{step.body}</p>
            </section>
          ))}
        </div>

        <div className="guide-tip">
          Tip: You can tap the <strong>?</strong> button at the top right
          anytime to open this guide again.
        </div>

        <button type="button" className="btn-accent" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>
  );
}
