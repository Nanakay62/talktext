import { useState, type FormEvent } from 'react';
import { DEFAULT_QUICK_REPLIES } from '../lib/localData';
import type { SavedPhrase } from '../types/caption';
import {
  CloseIcon,
  EditIcon,
  ExpandIcon,
  PlusIcon,
  TrashIcon,
} from './Icons';

interface TypeReplySheetProps {
  open: boolean;
  draft: string;
  onChangeDraft: (next: string) => void;
  savedPhrases: SavedPhrase[];
  onAddPhrase: (text: string) => void;
  onEditPhrase: (id: string, text: string) => void;
  onDeletePhrase: (id: string) => void;
  onShow: (text: string) => void;
  onClose: () => void;
}

export function TypeReplySheet({
  open,
  draft,
  onChangeDraft,
  savedPhrases,
  onAddPhrase,
  onEditPhrase,
  onDeletePhrase,
  onShow,
  onClose,
}: TypeReplySheetProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  if (!open) return null;

  const trimmedDraft = draft.trim();

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!trimmedDraft) return;
    onShow(trimmedDraft);
  };

  const handleSaveCustom = () => {
    if (!trimmedDraft) return;
    onAddPhrase(trimmedDraft);
  };

  const startEdit = (phrase: SavedPhrase) => {
    setEditingId(phrase.id);
    setEditingText(phrase.text);
  };

  const saveEdit = () => {
    if (!editingId) return;
    const trimmed = editingText.trim();
    if (trimmed) {
      onEditPhrase(editingId, trimmed);
    }
    setEditingId(null);
    setEditingText('');
  };

  return (
    <div
      className="sheet-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Quick replies and type"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel glass-sheet">
        <div className="sheet-header">
          <h2 className="sheet-title">Type or pick a reply</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close type sheet"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="quick-reply-grid" role="group" aria-label="Quick replies">
          {DEFAULT_QUICK_REPLIES.map((phrase) => (
            <button
              key={phrase}
              type="button"
              className={`btn-chip quick-reply-btn${
                trimmedDraft === phrase ? ' btn-chip--active' : ''
              }`}
              onClick={() => onChangeDraft(phrase)}
            >
              {phrase}
            </button>
          ))}
        </div>

        {savedPhrases.length > 0 && (
          <section className="setting-group" aria-label="Saved phrases">
            <strong>Saved phrases</strong>
            <div className="saved-phrase-list">
              {savedPhrases.map((phrase) => (
                <div key={phrase.id} className="saved-phrase-row">
                  {editingId === phrase.id ? (
                    <div className="saved-phrase-edit">
                      <label
                        className="visually-hidden"
                        htmlFor={`edit-phrase-${phrase.id}`}
                      >
                        Edit saved phrase
                      </label>
                      <input
                        id={`edit-phrase-${phrase.id}`}
                        type="text"
                        className="text-input"
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        maxLength={200}
                      />
                      <button
                        type="button"
                        className="btn-accent"
                        onClick={saveEdit}
                        disabled={!editingText.trim()}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`btn-chip saved-phrase-pick${
                          trimmedDraft === phrase.text ? ' btn-chip--active' : ''
                        }`}
                        onClick={() => onChangeDraft(phrase.text)}
                      >
                        {phrase.text}
                      </button>
                      <div className="saved-phrase-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => startEdit(phrase)}
                          aria-label={`Edit phrase ${phrase.text}`}
                        >
                          <EditIcon />
                        </button>
                        <button
                          type="button"
                          className="icon-btn btn-icon-danger"
                          onClick={() => onDeletePhrase(phrase.id)}
                          aria-label={`Delete phrase ${phrase.text}`}
                        >
                          <TrashIcon />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        <form className="type-sheet-form" onSubmit={handleSubmit}>
          <div className="type-input-row">
            <div className="input-clear-wrap">
              <label className="visually-hidden" htmlFor="type-reply-input">
                Type a custom reply
              </label>
              <input
                id="type-reply-input"
                type="text"
                className="text-input input-with-clear"
                value={draft}
                onChange={(e) => onChangeDraft(e.target.value)}
                placeholder="Type a custom reply..."
                maxLength={1000}
              />
              {draft.length > 0 && (
                <button
                  type="button"
                  className="input-clear-btn"
                  onClick={() => onChangeDraft('')}
                  aria-label="Clear typed text"
                >
                  <CloseIcon />
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn-chip"
              onClick={handleSaveCustom}
              disabled={!trimmedDraft}
              aria-label="Save phrase"
              title="Save phrase"
            >
              <PlusIcon />
            </button>
          </div>

          <button
            type="submit"
            className="btn-primary-pill"
            style={{ width: '100%' }}
            disabled={!trimmedDraft}
          >
            <ExpandIcon />
            <span>Show</span>
          </button>
        </form>
      </div>
    </div>
  );
}
