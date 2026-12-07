import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionLike,
} from '../device';
import { SpeechController } from '../speech';

class FakeRecognition implements SpeechRecognitionLike {
  continuous = false;
  interimResults = false;
  lang = '';
  onstart: ((ev: Event) => void) | null = null;
  onend: ((ev: Event) => void) | null = null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null = null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null = null;

  startCount = 0;
  stopCount = 0;

  start(): void {
    this.startCount += 1;
    this.onstart?.(new Event('start'));
  }

  stop(): void {
    this.stopCount += 1;
    this.onend?.(new Event('end'));
  }

  abort(): void {
    this.onend?.(new Event('end'));
  }

  addEventListener(): void {}
  removeEventListener(): void {}
  dispatchEvent(): boolean {
    return true;
  }

  emitResult(transcript: string, isFinal: boolean, resultIndex = 0) {
    const results = {
      length: resultIndex + 1,
      [resultIndex]: {
        isFinal,
        length: 1,
        0: { transcript, confidence: 0.95 },
      },
    };
    this.onresult?.({
      ...new Event('result'),
      resultIndex,
      results,
    } as unknown as SpeechRecognitionEventLike);
  }

  emitError(error: string) {
    this.onerror?.({
      ...new Event('error'),
      error,
    } as SpeechRecognitionErrorEventLike);
  }

  emitEnd() {
    this.onend?.(new Event('end'));
  }
}

describe('SpeechController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('configures continuous=true, interimResults=true, and defaults to en-GH', () => {
    const created: FakeRecognition[] = [];
    const ctrl = new SpeechController({
      createRecognition: () => {
        const rec = new FakeRecognition();
        created.push(rec);
        return rec;
      },
    });

    expect(ctrl.start()).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0].continuous).toBe(true);
    expect(created[0].interimResults).toBe(true);
    expect(created[0].lang).toBe('en-GH');
    ctrl.dispose();
  });

  it('auto-restarts when onend fires while listening, and stops cleanly on stop()', () => {
    const created: FakeRecognition[] = [];
    const states: string[] = [];
    const ctrl = new SpeechController({
      createRecognition: () => {
        const rec = new FakeRecognition();
        created.push(rec);
        return rec;
      },
      onStateChange: (s) => states.push(s),
    });

    ctrl.start();
    expect(created).toHaveLength(1);

    // Simulate iOS premature onend while mic is still on
    created[0].emitEnd();
    expect(states).toContain('restarting');

    vi.advanceTimersByTime(200);
    expect(created).toHaveLength(2);

    // Explicit stop should NOT restart
    ctrl.stop();
    vi.advanceTimersByTime(2000);
    expect(created).toHaveLength(2);
    expect(states[states.length - 1]).toBe('idle');
    ctrl.dispose();
  });

  it('throttles interim emissions (~3/sec) and emits final utterances cleanly', () => {
    const rec = new FakeRecognition();
    const interims: string[] = [];
    const finals: string[] = [];

    const ctrl = new SpeechController({
      interimThrottleMs: 333,
      createRecognition: () => rec,
      onInterim: (t) => interims.push(t),
      onFinal: (t) => finals.push(t),
    });

    ctrl.start();

    rec.emitResult('hel', false);
    rec.emitResult('hello', false);
    rec.emitResult('hello wor', false);
    // Immediate leading emit only; trailing waits 333ms
    expect(interims).toEqual(['hel']);

    vi.advanceTimersByTime(340);
    expect(interims).toEqual(['hel', 'hello wor']);

    // Final result emits immediately and clears interim
    rec.emitResult('hello world', true);
    expect(finals).toEqual(['hello world']);
    expect(interims[interims.length - 1]).toBe('');
    ctrl.dispose();
  });

  it('maps fatal permission errors and stops auto-restarts', () => {
    const rec = new FakeRecognition();
    const errors: string[] = [];
    const states: string[] = [];

    const ctrl = new SpeechController({
      createRecognition: () => rec,
      onError: (e) => {
        if (e) errors.push(e.code);
      },
      onStateChange: (s) => states.push(s),
    });

    ctrl.start();
    rec.emitError('not-allowed');
    vi.advanceTimersByTime(1000);

    expect(errors).toContain('not-allowed');
    expect(states[states.length - 1]).toBe('error');
    expect(ctrl.isListeningWanted()).toBe(false);
    ctrl.dispose();
  });

  it('stops listening and transitions to error after repeated transient errors', () => {
    const rec = new FakeRecognition();
    const states: string[] = [];

    const ctrl = new SpeechController({
      createRecognition: () => rec,
      onStateChange: (s) => states.push(s),
    });

    ctrl.start();
    rec.emitError('network');
    rec.emitError('network');
    rec.emitError('network');

    expect(states[states.length - 1]).toBe('error');
    expect(ctrl.isListeningWanted()).toBe(false);
    ctrl.dispose();
  });

  it('retries transient audio-capture errors before surfacing fatal error', () => {
    const instances: FakeRecognition[] = [];
    const errors: Array<string | null> = [];
    const states: string[] = [];

    const ctrl = new SpeechController({
      createRecognition: () => {
        const rec = new FakeRecognition();
        instances.push(rec);
        return rec;
      },
      onError: (e) => errors.push(e ? e.code : null),
      onStateChange: (s) => states.push(s),
    });

    ctrl.start();
    // Transient audio-capture errors retry silently without stopping (< 3 consecutive)
    instances[0]!.emitError('audio-capture');
    instances[0]!.emitError('audio-capture');
    instances[0]!.emitEnd();
    expect(errors.filter(Boolean)).toEqual([]);
    expect(ctrl.isListeningWanted()).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(instances.length).toBe(2);

    // Receiving a speech result resets the consecutive error counter back to 0
    instances[1]!.emitResult('hello', true);
    instances[1]!.emitError('audio-capture');
    instances[1]!.emitError('audio-capture');
    expect(ctrl.isListeningWanted()).toBe(true);
    expect(errors.filter(Boolean)).toEqual([]);

    // Third consecutive audio-capture stops listening and emits error
    instances[1]!.emitError('audio-capture');
    expect(states[states.length - 1]).toBe('error');
    expect(ctrl.isListeningWanted()).toBe(false);
    expect(errors).toContain('audio-capture');
    ctrl.dispose();
  });
});
