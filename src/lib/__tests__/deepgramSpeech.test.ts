import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildDeepgramListenUrl,
  DeepgramSpeechController,
  downsampleFloat32ToInt16,
  parseKeyterms,
} from '../deepgramSpeech';

describe('deepgramSpeech helpers', () => {
  it('parses, deduplicates, filters, and caps keyterms', () => {
    const terms = parseKeyterms(
      'Adei,  adei, Kwame, x, Makola market\nCan you use the lift'
    );
    expect(terms).toEqual([
      'Adei',
      'Kwame',
      'Makola market',
      'Can you use the lift',
    ]);

    const twenty = Array.from({ length: 20 }, (_, i) => `Term${i}`).join(', ');
    expect(parseKeyterms(twenty)).toHaveLength(15);
  });

  it('builds a Deepgram Nova-3 live streaming URL with keyterms and formatting', () => {
    const url = buildDeepgramListenUrl('en-GH', ['Adei', 'Makola']);
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      'wss://api.deepgram.com/v1/listen'
    );
    expect(parsed.searchParams.get('model')).toBe('nova-3');
    expect(parsed.searchParams.get('language')).toBe('en');
    expect(parsed.searchParams.get('encoding')).toBe('linear16');
    expect(parsed.searchParams.get('sample_rate')).toBe('16000');
    expect(parsed.searchParams.get('smart_format')).toBe('true');
    expect(parsed.searchParams.get('punctuate')).toBe('true');
    expect(parsed.searchParams.get('interim_results')).toBe('true');
    expect(parsed.searchParams.getAll('keyterm')).toEqual(['Adei', 'Makola']);

    expect(
      new URL(buildDeepgramListenUrl('en-GB', [])).searchParams.get('language')
    ).toBe('en-GB');
  });

  it('downsamples Float32 audio to 16kHz Int16 PCM with clamping', () => {
    const at48k = new Float32Array(480);
    for (let i = 0; i < at48k.length; i++) {
      at48k[i] = i % 2 === 0 ? 1.5 : -1.5;
    }
    const downsampled = downsampleFloat32ToInt16(at48k, 48000, 16000);
    expect(downsampled.length).toBe(160);
    expect(downsampled[0]).toBe(32767);

    const sameRate = downsampleFloat32ToInt16(
      new Float32Array([-1, 0, 1]),
      16000,
      16000
    );
    expect(Array.from(sameRate)).toEqual([-32768, 0, 32767]);
  });
});

describe('DeepgramSpeechController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('streams word-by-word interims, finalizes on speech_final and UtteranceEnd, and sends CloseStream on stop', async () => {
    const stopTrack = vi.fn();
    vi.stubGlobal('navigator', {
      onLine: true,
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: stopTrack }],
        }),
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          token: 'jwt-temp-token',
          expiresIn: 60,
          subprotocol: 'bearer',
        }),
      })
    );

    const sockets: FakeWebSocket[] = [];
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;

      url: string;
      protocols: string | string[] | undefined;
      readyState = FakeWebSocket.CONNECTING;
      binaryType = 'blob';
      sent: Array<string | ArrayBuffer> = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;

      constructor(url: string, protocols?: string | string[]) {
        this.url = url;
        this.protocols = protocols;
        sockets.push(this);
      }

      send(payload: string | ArrayBuffer) {
        this.sent.push(payload);
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.onclose?.();
      }

      emitOpen() {
        this.readyState = FakeWebSocket.OPEN;
        this.onopen?.();
      }

      emitMessage(data: unknown) {
        this.onmessage?.({ data: JSON.stringify(data) });
      }
    }

    vi.stubGlobal('WebSocket', FakeWebSocket);

    const interims: string[] = [];
    const finals: string[] = [];

    const ctrl = new DeepgramSpeechController({
      lang: 'en-GH',
      promptHints: 'Adei, Kwame',
      onInterim: (t) => interims.push(t),
      onFinal: (t) => finals.push(t),
    });

    expect(ctrl.start()).toBe(true);
    await vi.advanceTimersByTimeAsync(10);

    expect(sockets).toHaveLength(1);
    const ws = sockets[0]!;
    expect(ws.protocols).toEqual(['bearer', 'jwt-temp-token']);
    expect(ws.url).toContain('keyterm=Adei');

    ws.emitOpen();

    // Word-by-word interim result
    ws.emitMessage({
      type: 'Results',
      is_final: false,
      speech_final: false,
      channel: { alternatives: [{ transcript: 'Can you' }] },
    });
    expect(interims[interims.length - 1]).toBe('Can you');

    // Final part (not yet speech_final) buffers cleanly ahead of next interim
    ws.emitMessage({
      type: 'Results',
      is_final: true,
      speech_final: false,
      channel: { alternatives: [{ transcript: 'Can you use' }] },
    });
    expect(finals).toEqual([]);
    expect(interims[interims.length - 1]).toBe('Can you use');

    // speech_final completes the utterance immediately
    ws.emitMessage({
      type: 'Results',
      is_final: true,
      speech_final: true,
      channel: { alternatives: [{ transcript: 'the lift?' }] },
    });
    expect(finals).toEqual(['Can you use the lift?']);

    // UtteranceEnd flushes non-speech_final buffered segment
    ws.emitMessage({
      type: 'Results',
      is_final: true,
      speech_final: false,
      channel: { alternatives: [{ transcript: 'Yes please.' }] },
    });
    ws.emitMessage({ type: 'UtteranceEnd' });
    expect(finals).toEqual(['Can you use the lift?', 'Yes please.']);

    ctrl.stop();
    expect(ws.sent).toContain(JSON.stringify({ type: 'CloseStream' }));
    expect(stopTrack).toHaveBeenCalled();
    ctrl.dispose();
  });

  it('calls onFallback when /api/deepgram-token returns 403 or 503', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
      })
    );

    const onFallback = vi.fn();
    const ctrl = new DeepgramSpeechController({
      lang: 'en-GH',
      onFallback,
    });

    expect(ctrl.start()).toBe(true);
    await vi.advanceTimersByTimeAsync(10);

    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(ctrl.isListeningWanted()).toBe(false);
    ctrl.dispose();
  });
});
