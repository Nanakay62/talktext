import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CloseIcon, SendIcon } from './Icons';

interface ReplyComposerProps {
  placeholder?: string;
  onSend: (text: string) => void | Promise<void>;
  onClose?: () => void;
  autoFocus?: boolean;
  disabled?: boolean;
}

export function ReplyComposer({
  placeholder = 'Type to show or reply...',
  onSend,
  onClose,
  autoFocus = true,
  disabled = false,
}: ReplyComposerProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus();
    }
  }, [autoFocus]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending || disabled) return;
    setSending(true);
    try {
      await onSend(trimmed);
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      className="composer-bar glass-bar"
      onSubmit={(e) => void handleSubmit(e)}
    >
      <label className="visually-hidden" htmlFor="reply-composer-input">
        {placeholder}
      </label>
      <input
        ref={inputRef}
        id="reply-composer-input"
        type="text"
        className="text-input"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={placeholder}
        maxLength={1000}
        disabled={disabled}
      />
      <button
        type="submit"
        className="btn-accent"
        style={{ minWidth: 48, padding: '0 14px' }}
        aria-label="Send message"
        disabled={disabled || sending || !draft.trim()}
      >
        <SendIcon />
      </button>
      {onClose && (
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close keyboard"
        >
          <CloseIcon />
        </button>
      )}
    </form>
  );
}
