import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { ActiveTurn, Member, Room } from '../types/caption';
import { CloseIcon, ShareIcon, StopCircleIcon } from './Icons';

interface AddPhoneDrawerProps {
  open: boolean;
  onClose: () => void;
  room: Room | null;
  members: Member[];
  activeTurn: ActiveTurn | null;
  isCreating: boolean;
  roomError: string | null;
  onRetryCreate: () => void;
  onApprove: (userId: string) => void;
  onRemove: (userId: string) => void;
  onEndTurn: () => void;
  onEndRoom: () => void;
}

export function AddPhoneDrawer({
  open,
  onClose,
  room,
  members,
  activeTurn,
  isCreating,
  roomError,
  onRetryCreate,
  onApprove,
  onRemove,
  onEndTurn,
  onEndRoom,
}: AddPhoneDrawerProps) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const joinUrl = room
    ? `${window.location.origin}/join?code=${room.code}`
    : '';

  useEffect(() => {
    if (!open || !joinUrl) {
      setQrSvg('');
      return;
    }
    let cancelled = false;
    void QRCode.toString(joinUrl, {
      type: 'svg',
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((svg) => {
        if (!cancelled) setQrSvg(svg);
      })
      .catch(() => {
        if (!cancelled) setQrSvg('');
      });

    return () => {
      cancelled = true;
    };
  }, [joinUrl, open]);

  useEffect(() => {
    if (!open) setConfirmEnd(false);
  }, [open]);

  if (!open) return null;

  const pendingMembers = members.filter((m) => m.status === 'pending');
  const approvedMembers = members.filter((m) => m.status === 'approved');
  const formattedCode = room
    ? `${room.code.slice(0, 3)} ${room.code.slice(3)}`
    : '';

  const handleShare = async () => {
    if (!joinUrl || !room) return;
    setShareFeedback(null);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: "Join Adei's TalkText",
          text: `Join live captions with code ${room.code}`,
          url: joinUrl,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(joinUrl);
      setShareFeedback('Link copied');
      setTimeout(() => setShareFeedback(null), 2500);
    } catch {
      setShareFeedback(joinUrl);
    }
  };

  return (
    <div
      className="sheet-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Add a speaker phone"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel glass-sheet">
        <div className="sheet-header">
          <h2 className="sheet-title">Add a phone</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close Add a phone"
          >
            <CloseIcon />
          </button>
        </div>

        <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
          Your existing captions stay on screen. Speakers take turns one at a
          time so words are never captioned twice.
        </p>

        {roomError && (
          <div className="alert-banner alert-banner--error" role="alert">
            <span>{roomError}</span>
            {!room && (
              <button type="button" className="btn-chip" onClick={onRetryCreate}>
                Retry
              </button>
            )}
          </div>
        )}

        {isCreating && !room && (
          <div className="room-code-box">
            <strong>Starting room...</strong>
          </div>
        )}

        {room && (
          <>
            <div className="room-code-box">
              <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                6-digit code
              </span>
              <div
                className="room-code-digits"
                aria-label={`Room code ${room.code}`}
              >
                {formattedCode}
              </div>

              {qrSvg && (
                <div
                  className="qr-box"
                  aria-label="QR code to join as speaker"
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              )}

              <button
                type="button"
                className="btn-accent"
                style={{ width: '100%' }}
                onClick={() => void handleShare()}
              >
                <ShareIcon />
                <span>{shareFeedback || 'Share join link'}</span>
              </button>
            </div>

            {pendingMembers.length > 0 && (
              <section aria-label="Pending requests">
                <strong style={{ display: 'block', marginBottom: 8 }}>
                  Waiting for approval ({pendingMembers.length})
                </strong>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {pendingMembers.map((m) => (
                    <div key={m.user_id} className="member-row">
                      <strong>{m.display_name}</strong>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="btn-approve"
                          onClick={() => onApprove(m.user_id)}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={() => onRemove(m.user_id)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section aria-label="Approved speakers">
              <strong style={{ display: 'block', marginBottom: 8 }}>
                Speakers ({approvedMembers.length} / 8)
              </strong>
              {approvedMembers.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                  No speakers joined yet.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {approvedMembers.map((m) => {
                    const isSpeaking = activeTurn?.speakerId === m.user_id;
                    return (
                      <div key={m.user_id} className="member-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong>{m.display_name}</strong>
                          {isSpeaking && (
                            <span className="status-pill status-pill--blue">
                              <span className="status-dot" aria-hidden="true" />
                              Speaking
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          {isSpeaking && (
                            <button
                              type="button"
                              className="btn-chip"
                              onClick={onEndTurn}
                            >
                              <StopCircleIcon />
                              <span>End turn</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-danger"
                            onClick={() => onRemove(m.user_id)}
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {!confirmEnd ? (
              <button
                type="button"
                className="btn-danger"
                style={{ width: '100%' }}
                onClick={() => setConfirmEnd(true)}
              >
                End multi-phone session
              </button>
            ) : (
              <div className="setting-group">
                <span>Disconnect all speakers and delete room?</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-chip"
                    style={{ flex: 1 }}
                    onClick={() => setConfirmEnd(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    style={{ flex: 1 }}
                    onClick={() => {
                      onEndRoom();
                      onClose();
                    }}
                  >
                    End room
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
