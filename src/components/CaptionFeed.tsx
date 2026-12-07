import { useEffect, useRef, useState } from 'react';
import type { CaptionItem, InterimCaption } from '../types/caption';
import { ChevronDownIcon, ExpandIcon, TrashIcon, EditIcon } from './Icons';

interface CaptionFeedProps {
  captions: CaptionItem[];
  localInterim: string;
  remoteInterims: InterimCaption[];
  fontSize: number;
  isRoomActive: boolean;
  onTapWord: (captionId: string, word: string) => void;
  onDeleteCaption: (captionId: string) => void;
  onShowReply: (text: string) => void;
  topSlot?: React.ReactNode;
}

interface ContextMenuState {
  captionId: string;
  defaultWord: string;
}

function cleanWordToken(token: string): string {
  return token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function firstMeaningfulWord(text: string): string {
  const parts = text.trim().split(/\s+/);
  for (const part of parts) {
    const cleaned = cleanWordToken(part);
    if (cleaned) return cleaned;
  }
  return parts[0] ?? '';
}

export function CaptionFeed({
  captions,
  localInterim,
  remoteInterims,
  fontSize,
  isRoomActive,
  onTapWord,
  onDeleteCaption,
  onShowReply,
  topSlot,
}: CaptionFeedProps) {
  const feedRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [menuState, setMenuState] = useState<ContextMenuState | null>(null);

  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextWordClickRef = useRef(false);

  const hasLiveContent =
    captions.length > 0 ||
    Boolean(localInterim.trim()) ||
    remoteInterims.length > 0;

  useEffect(() => {
    if (!autoScroll || !feedRef.current) return;
    feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [autoScroll, captions, localInterim, remoteInterims]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerStartRef.current = null;
  };

  const startLongPress = (
    captionId: string,
    fallbackText: string,
    tappedToken: string | undefined,
    clientX: number,
    clientY: number
  ) => {
    clearLongPress();
    pointerStartRef.current = { x: clientX, y: clientY };
    const defaultWord =
      (tappedToken ? cleanWordToken(tappedToken) : '') ||
      firstMeaningfulWord(fallbackText);

    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      suppressNextWordClickRef.current = true;
      setMenuState({ captionId, defaultWord });
    }, 500);
  };

  const handlePointerMove = (clientX: number, clientY: number) => {
    if (!pointerStartRef.current || !longPressTimerRef.current) return;
    const dx = clientX - pointerStartRef.current.x;
    const dy = clientY - pointerStartRef.current.y;
    if (Math.hypot(dx, dy) > 10) {
      clearLongPress();
    }
  };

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
        className="caption-viewport"
        style={{ '--caption-size': `${fontSize}px` } as React.CSSProperties}
        onScroll={handleScroll}
        aria-live="polite"
        aria-relevant="additions text"
      >
        {topSlot}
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

              const tokens = item.text.split(/(\s+)/);

              return (
                <article
                  key={item.id}
                  className={`caption-item ${
                    item.isReaderReply ? 'caption-item--reply' : recencyClass
                  }${item.nameAlertMatched ? ' caption-item--name-alert' : ''}`}
                  onPointerDown={(e) => {
                    const target = e.target as HTMLElement | null;
                    const wordAttr = target
                      ?.closest('[data-word]')
                      ?.getAttribute('data-word');
                    startLongPress(
                      item.id,
                      item.text,
                      wordAttr ?? undefined,
                      e.clientX,
                      e.clientY
                    );
                  }}
                  onPointerMove={(e) =>
                    handlePointerMove(e.clientX, e.clientY)
                  }
                  onPointerUp={clearLongPress}
                  onPointerCancel={clearLongPress}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    clearLongPress();
                    const target = e.target as HTMLElement | null;
                    const wordAttr = target
                      ?.closest('[data-word]')
                      ?.getAttribute('data-word');
                    setMenuState({
                      captionId: item.id,
                      defaultWord:
                        (wordAttr ? cleanWordToken(wordAttr) : '') ||
                        firstMeaningfulWord(item.text),
                    });
                  }}
                >
                  {showSpeakerName && (
                    <span className="caption-speaker">{item.senderName}</span>
                  )}

                  <p className="caption-text">
                    {tokens.map((token, tokenIdx) => {
                      if (!token || /^\s+$/.test(token)) {
                        return <span key={tokenIdx}>{token}</span>;
                      }
                      const cleaned = cleanWordToken(token);
                      if (!cleaned) {
                        return <span key={tokenIdx}>{token}</span>;
                      }
                      return (
                        <button
                          key={tokenIdx}
                          type="button"
                          className="caption-word"
                          data-word={cleaned}
                          onClick={() => {
                            if (suppressNextWordClickRef.current) {
                              suppressNextWordClickRef.current = false;
                              return;
                            }
                            onTapWord(item.id, cleaned);
                          }}
                        >
                          {token}
                        </button>
                      );
                    })}
                  </p>

                  {item.isReaderReply && (
                    <div className="caption-reply-footer">
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => onShowReply(item.text)}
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
            bottom: 'calc(96px + env(safe-area-inset-bottom))',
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

      {menuState && (
        <div
          className="sheet-scrim"
          role="dialog"
          aria-modal="true"
          aria-label="Caption options"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenuState(null);
          }}
        >
          <div className="sheet-panel glass-sheet" style={{ maxWidth: 360 }}>
            <h2 className="sheet-title">Caption options</h2>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                onDeleteCaption(menuState.captionId);
                setMenuState(null);
              }}
            >
              <TrashIcon />
              <span>Delete this caption</span>
            </button>
            <button
              type="button"
              className="btn-chip"
              onClick={() => {
                onTapWord(menuState.captionId, menuState.defaultWord);
                setMenuState(null);
              }}
            >
              <EditIcon />
              <span>Fix word</span>
            </button>
            <button
              type="button"
              className="btn-chip"
              onClick={() => setMenuState(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
