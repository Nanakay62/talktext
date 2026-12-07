import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { ReaderPage } from '../ReaderPage';

let latestRecognition: MockSpeechRecognition | null = null;

class MockSpeechRecognition {
  continuous = false;
  interimResults = false;
  lang = '';
  onstart: ((ev: Event) => void) | null = null;
  onend: ((ev: Event) => void) | null = null;
  onerror: ((ev: { error: string }) => void) | null = null;
  onresult: ((ev: Event) => void) | null = null;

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
}

describe('ReaderPage (Main button & Liquid Glass states)', () => {
  afterEach(() => {
    latestRecognition = null;
    delete (window as unknown as { SpeechRecognition?: unknown })
      .SpeechRecognition;
  });

  it('matches button label/icon to Ready, Listening (no flicker on restart), Paused/Resume, and stops cleanly on mic error', async () => {
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition =
      MockSpeechRecognition;

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ReaderPage />
      </MemoryRouter>
    );

    // 1. Ready (never started): status "Ready", button "Start"
    expect(screen.getByRole('status')).toHaveTextContent('Ready');
    expect(
      screen.getByRole('button', { name: /^Start$/i })
    ).toBeInTheDocument();

    // 2. Listening: status "Listening", button "Pause"
    await user.click(screen.getByRole('button', { name: /^Start$/i }));
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    expect(
      screen.getByRole('button', { name: /^Pause$/i })
    ).toBeInTheDocument();

    // 3. Automatic recognition restart must NOT flicker status or button label
    act(() => {
      latestRecognition?.emitUnexpectedEnd();
    });
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    expect(
      screen.getByRole('button', { name: /^Pause$/i })
    ).toBeInTheDocument();

    // 4. Paused by user: status "Paused", button "Resume"
    await user.click(screen.getByRole('button', { name: /^Pause$/i }));
    expect(screen.getByRole('status')).toHaveTextContent('Paused');
    expect(
      screen.getByRole('button', { name: /^Resume$/i })
    ).toBeInTheDocument();

    // Resume back to Listening
    await user.click(screen.getByRole('button', { name: /^Resume$/i }));
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    expect(
      screen.getByRole('button', { name: /^Pause$/i })
    ).toBeInTheDocument();

    // 5. Blocked mic / fatal error: clear message shown, status is NOT Listening, button is Resume
    act(() => {
      latestRecognition?.emitError('not-allowed');
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Microphone access was blocked/i
    );
    expect(screen.getByRole('status')).not.toHaveTextContent('Listening');
    expect(screen.getByRole('status')).toHaveTextContent('Paused');
    expect(
      screen.getByRole('button', { name: /^Resume$/i })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Dismiss/i }));

    // Existing features still work: Type composer hidden until tapped, Add phone keeps captions, Settings works
    const typeBtn = screen.getByRole('button', { name: /^Type$/i });
    expect(
      screen.queryByPlaceholderText(/Type to show or reply/i)
    ).not.toBeInTheDocument();

    await user.click(typeBtn);
    await user.type(
      screen.getByPlaceholderText(/Type to show or reply/i),
      'Please speak slower'
    );
    await user.click(screen.getByRole('button', { name: /Send message/i }));
    expect(screen.getByText('Please speak slower')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Add phone$/i }));
    expect(
      screen.getByRole('dialog', { name: /Add a speaker phone/i })
    ).toBeInTheDocument();
    expect(screen.getByText('Please speak slower')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /Close Add a phone/i })
    );

    await user.click(screen.getByRole('button', { name: /Open settings/i }));
    expect(
      screen.getByRole('dialog', { name: /Settings/i })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Clear captions/i }));
    expect(screen.queryByText('Please speak slower')).not.toBeInTheDocument();
  });
});
