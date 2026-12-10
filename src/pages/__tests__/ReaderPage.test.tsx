import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReaderPage } from '../ReaderPage';

let latestRecognition: MockSpeechRecognition | null = null;

class MockSpeechRecognition {
  continuous = false;
  interimResults = false;
  lang = '';
  onstart: ((ev: Event) => void) | null = null;
  onend: ((ev: Event) => void) | null = null;
  onerror: ((ev: { error: string }) => void) | null = null;
  onresult: ((ev: unknown) => void) | null = null;

  constructor() {
    latestRecognition = this;
  }

  start() {
    this.onstart?.(new Event('start'));
  }

  stop() {
    this.onend?.(new Event('end'));
  }

  abort() {
    this.onend?.(new Event('end'));
  }

  emitUnexpectedEnd() {
    this.onend?.(new Event('end'));
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }

  emitFinal(transcript: string) {
    this.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          isFinal: true,
          length: 1,
          0: { transcript, confidence: 0.95 },
        },
      },
    });
  }
}

describe('ReaderPage (Quick replies, Show, Name alert, Word fixes, Clear & Delete)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    latestRecognition = null;
    delete (window as unknown as { SpeechRecognition?: unknown })
      .SpeechRecognition;
    delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis;
    delete (window as unknown as { SpeechSynthesisUtterance?: unknown })
      .SpeechSynthesisUtterance;
  });

  it('supports Ready/Listening/Paused states, Quick replies, Show overlay, Name alert, Word fixes, Clear + Undo, Delete single, and Clear everything', async () => {
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition =
      MockSpeechRecognition;

    const speakMock = vi.fn();
    const cancelMock = vi.fn();
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      speak: speakMock,
      cancel: cancelMock,
    };
    (
      window as unknown as { SpeechSynthesisUtterance: unknown }
    ).SpeechSynthesisUtterance = class {
      text: string;
      lang = '';
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    };

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ReaderPage />
      </MemoryRouter>
    );

    // 1. Main button & status states
    expect(screen.getByRole('status')).toHaveTextContent('Ready');
    await user.click(screen.getByRole('button', { name: /^Start$/i }));
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    expect(screen.getByRole('button', { name: /^Pause$/i })).toBeInTheDocument();

    act(() => {
      latestRecognition?.emitUnexpectedEnd();
    });
    expect(screen.getByRole('status')).toHaveTextContent('Listening');

    // 2. Quick replies, X clear, +, Edit, Delete, and Show to speaker
    await user.click(screen.getByRole('button', { name: /^Type$/i }));
    expect(
      screen.getByRole('dialog', { name: /Quick replies and type/i })
    ).toBeInTheDocument();

    for (const phrase of [
      'Say that again',
      'Slower, please',
      'Can you write it?',
      'Yes',
      'No',
      'Thank you',
    ]) {
      expect(screen.getByRole('button', { name: phrase })).toBeInTheDocument();
    }

    const customInput = screen.getByPlaceholderText(/Type a custom reply/i);
    await user.type(customInput, 'Wait at the gate');
    await user.click(screen.getByRole('button', { name: /Save phrase/i }));
    expect(
      screen.getByRole('button', { name: 'Wait at the gate' })
    ).toBeInTheDocument();

    // X button clears typed text
    await user.click(screen.getByRole('button', { name: /Clear typed text/i }));
    expect(customInput).toHaveValue('');

    // Tap quick phrase -> Show -> Speak it -> Clear returns to Type sheet
    await user.click(screen.getByRole('button', { name: 'Slower, please' }));
    await user.click(screen.getByRole('button', { name: /^Show$/i }));

    const showDialog = screen.getByRole('dialog', {
      name: /Shown to speaker/i,
    });
    expect(showDialog).toHaveTextContent('Slower, please');
    await user.click(screen.getByRole('button', { name: /Speak it/i }));
    expect(speakMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /^Clear$/i }));
    expect(
      screen.getByRole('dialog', { name: /Quick replies and type/i })
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Type a custom reply/i)).toHaveValue(
      ''
    );

    // Show again and tap anywhere to close
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    await user.click(screen.getByRole('button', { name: /^Show$/i }));
    await user.click(screen.getByRole('dialog', { name: /Shown to speaker/i }));
    expect(
      screen.queryByRole('dialog', { name: /Shown to speaker/i })
    ).not.toBeInTheDocument();

    // 3. Configure Name Alert in Settings
    await user.click(screen.getByRole('button', { name: /Open settings/i }));
    const nameInput = screen.getByLabelText(/Your name and nicknames/i);
    await user.type(nameInput, 'Adei, Adjoa');
    await user.click(screen.getByRole('button', { name: /Close settings/i }));

    // Emit speech with wrong word + matching name
    act(() => {
      latestRecognition?.emitFinal('Hello adei go to macaroni');
    });
    expect(screen.getByText('Someone said your name')).toBeInTheDocument();

    // 4. Tap caption word -> Fix word -> updates current & applies to future captions
    await user.click(screen.getByRole('button', { name: /^macaroni\.?$/ }));
    expect(screen.getByRole('dialog', { name: /Fix word/i })).toBeInTheDocument();
    await user.type(
      screen.getByLabelText(/Correct word or phrase/i),
      'Makola'
    );
    await user.click(screen.getByRole('button', { name: /^Save$/i }));

    expect(
      screen.getByRole('button', { name: /^Makola\.?$/ })
    ).toBeInTheDocument();

    act(() => {
      latestRecognition?.emitFinal('Meet at macaroni tomorrow');
    });
    expect(
      screen.getAllByRole('button', { name: /^Makola\.?$/ }).length
    ).toBeGreaterThanOrEqual(2);

    // 5. Long-press / context menu -> Delete single caption
    const firstCaptionArticle = screen
      .getByRole('button', { name: 'adei' })
      .closest('article');
    expect(firstCaptionArticle).not.toBeNull();
    fireEvent.contextMenu(firstCaptionArticle!);
    expect(
      screen.getByRole('dialog', { name: /Caption options/i })
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /Delete this caption/i })
    );
    expect(screen.queryByRole('button', { name: 'adei' })).not.toBeInTheDocument();

    // 6. Clear captions with confirmation + Undo without interrupting Listening
    await user.click(screen.getByRole('button', { name: /Open settings/i }));
    await user.click(screen.getByRole('button', { name: /^Clear captions$/i }));
    expect(screen.getByText('Clear all captions?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Clear$/i }));

    // Still listening!
    expect(
      within(screen.getByRole('banner')).getByRole('status')
    ).toHaveTextContent('Listening');
    expect(screen.getByText('Captions cleared')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^tomorrow\.?$/ })
    ).not.toBeInTheDocument();

    // Undo restores the cleared caption
    await user.click(screen.getByRole('button', { name: /^Undo$/i }));
    expect(
      screen.getByRole('button', { name: /^tomorrow\.?$/ })
    ).toBeInTheDocument();

    // 7. Clear everything on this phone (no undo)
    await user.click(screen.getByRole('button', { name: /Open settings/i }));
    await user.click(
      screen.getByRole('button', { name: /Clear everything on this phone/i })
    );
    await user.click(screen.getByRole('button', { name: /^Clear everything$/i }));

    expect(
      screen.queryByRole('button', { name: /^tomorrow\.?$/ })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Captions cleared')).not.toBeInTheDocument();
    expect(localStorage.getItem('talktext_saved_phrases')).toBe('[]');
    expect(localStorage.getItem('talktext_word_fixes')).toBe('[]');
    expect(localStorage.getItem('talktext_name_alert_names')).toBe('');
  });

  it('opens the user guide from both the top-bar ? button and inside Settings', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ReaderPage />
      </MemoryRouter>
    );

    // Top-bar ? button opens User Guide
    await user.click(screen.getByRole('button', { name: /Open user guide/i }));
    expect(
      screen.getByRole('dialog', { name: /User guide/i })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Got it$/i }));
    expect(
      screen.queryByRole('dialog', { name: /User guide/i })
    ).not.toBeInTheDocument();

    // Open guide button inside Settings also opens User Guide cleanly
    await user.click(screen.getByRole('button', { name: /Open settings/i }));
    await user.click(screen.getByRole('button', { name: /Open guide/i }));
    expect(
      screen.getByRole('dialog', { name: /User guide/i })
    ).toBeInTheDocument();
  });
});
