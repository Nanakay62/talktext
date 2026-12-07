import { useState } from 'react';
import { isIOS, isStandalonePWA } from '../lib/device';

interface IosPwaBannerProps {
  forceShow?: boolean;
}

export function IosPwaBanner({ forceShow = false }: IosPwaBannerProps) {
  const [copied, setCopied] = useState(false);

  if (!forceShow && !(isIOS() && isStandalonePWA())) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="alert-banner alert-banner--warn" role="alert">
      <span>
        If voice captions do not start in the Home Screen app, open Adei&apos;s
        TalkText in <strong>Safari</strong>.
      </span>
      <button type="button" className="btn-chip" onClick={handleCopy}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}
