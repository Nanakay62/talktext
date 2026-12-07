import { useEffect, useRef, useState } from 'react';
import type { CaptionItem, InterimCaption } from '../types/caption';
import { ChevronDownIcon, CloseIcon, ExpandIcon } from './Icons';

interface CaptionFeedProps {
  captions: CaptionItem[];
  localInterim: string;
  remoteInterims: InterimCaption[];
  fontSize: number;
  isRoomActive: boolean;
  keyboardOpen: boolean;
}

export function CaptionFeed({
  captions,
  localInterim,
  remoteInterims,
  fontSize,
  isRoomActive,
  keyboardOpen,
}: CaptionFeedProps) {
  const feedRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [bigCardText, setBigCardText] = useState<string | null>(null);

  const hasLiveContent =
    captions.length > 0 ||
    Boolean(localInterim.trim()) ||
    remoteInterims.length > 0;

  useEffect(() => {
    if (!autoScroll || !feedRef.current) return;
    feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [autoScroll, captions, localInterim, remoteInterims, keyboardOpen]);

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoScroll(distanceFromBottom < 72);
  };

  const jumpToLatest = () => {
    setAutoScroll(true);
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  };

  const hasInterim =
    Boolean(localInterim.trim()) || remoteInterims.length > 0;

  return (
    <>
      <main
        ref={feedRef}
        className={`caption-viewport${
          keyboardOpen ? ' caption-viewport--with-composer' : ''
        }`}
        style={{ '--caption-size': `${fontSize}px` } as React.CSSProperties}
        onScroll={handleScroll}
        aria-live="polite"
        aria-relevant="additions text"
      >
        {!hasLiveContent ? (
          <div className="empty-state">
            <h2 className="empty-state-title">Ready to caption</h2>
            <p className="empty-state-sub">
              Tap Start to see what people say.
            </p>
          </div>
        ) : (
          <>
            {captions.map((item, idx) => {
              const distanceFromEnd = captions.length - 1 - idx;
              const recencyClass =
                !hasInterim && distanceFromEnd === 0
                  ? 'caption-item--latest'
                  : distanceFromEnd <= 1
                    ? 'caption-item--recent'
                    : 'caption-item--older';

              const showSpeakerName =
                item.isReaderReply || isRoomActive || !item.isLocal;

              return (
                <article
                  key={item.id}
                  className={`caption-item ${
                    item.isReaderReply ? 'caption-item--reply' : recencyClass
                  }`}
                >
                  {showSpeakerName && (
                    <span className="caption-speaker">{item.senderName}</span>
                  )}

                  <p className="caption-text">{item.text}</p>

                  {item.isReaderReply && (
                    <div className="caption-reply-footer">
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => setBigCardText(item.text)}
                      >
                        <ExpandIcon />
                        <span>Show big</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}

            {localInterim.trim() && (
              <article className="caption-item caption-item--latest">
                <p className="caption-text caption-text--interim">
                  {localInterim}
                </p>
              </article>
            )}

            {remoteInterims.map((interim) => (
              <article
                key={`interim-${interim.senderId}`}
                className="caption-item caption-item--latest"
              >
                <span className="caption-speaker">{interim.senderName}</span>
                <p className="caption-text caption-text--interim">
                  {interim.text}
                </p>
              </article>
            ))}
          </>
        )}
      </main>

      {!autoScroll && hasLiveContent && (
        <div
          style={{
            position: 'absolute',
            bottom: keyboardOpen
              ? 'calc(168px + env(safe-area-inset-bottom))'
              : 'calc(96px + env(safe-area-inset-bottom))',
            right: 'max(16px, env(safe-area-inset-right))',
            zIndex: 19,
          }}
        >
          <button
            type="button"
            className="floating-pill-btn glass-bar"
            onClick={jumpToLatest}
          >
            <ChevronDownIcon />
            <span>Latest</span>
          </button>
        </div>
      )}

      {bigCardText !== null && (
        <div
          className="big-card-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Full-screen reply"
        >
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn-chip"
              onClick={() => setBigCardText(null)}
            >
              <CloseIcon />
              <span>Close</span>
            </button>
          </div>
          <p className="big-card-text">{bigCardText}</p>
          <div />
        </div>
      )}
    </>
  );
}
