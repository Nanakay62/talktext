import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkCloudTranscribeStatus,
  cleanWhisperTranscript,
  CloudSpeechController,
  pickBestAudioMimeType,
  resetCloudStatusCache,
} from '../cloudSpeech';

describe('cloudSpeech helpers', () => {
  beforeEach(() => {
    resetCloudStatusCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('picks the highest-priority supported audio MIME type', () => {
    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: (mime: string) => mime === 'audio/mp4',
    });
    expect(pickBestAudioMimeType()).toBe('audio/mp4');

    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: () => false,
    });
    expect(pickBestAudioMimeType()).toBe('');
  });

  it('caches and handles /api/transcribe availability checks safely', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ available: true, providers: ['groq', 'cloudflare'] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const status1 = await checkCloudTranscribeStatus();
    const status2 = await checkCloudTranscribeStatus();
    expect(status1).toEqual({
      available: true,
      providers: ['groq', 'cloudflare'],
      streamingAvailable: false,
      batchAvailable: true,
    });
    expect(status2).toEqual(status1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resetCloudStatusCache();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const errStatus = await checkCloudTranscribeStatus();
    expect(errStatus).toEqual({
      available: false,
      providers: [],
      streamingAvailable: false,
      batchAvailable: false,
    });
  });

  it('cleans Whisper silence tags and hallucination phrases without dropping real speech', () => {
    expect(cleanWhisperTranscript('  [BLANK_AUDIO]  ')).toBe('');
    expect(cleanWhisperTranscript('Thanks for watching.')).toBe('');
    expect(cleanWhisperTranscript('Thank you.')).toBe('Thank you.');
    expect(
      cleanWhisperTranscript('  Can you use the lift? [INAUDIBLE] ')
    ).toBe('Can you use the lift?');
  });
});

describe('CloudSpeechController fallback handling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('falls back to browser speech when /api/transcribe returns 503', async () => {
    const stopTrack = vi.fn();
    vi.stubGlobal('navigator', {
      onLine: true,
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: stopTrack }],
        }),
      },
    });

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      mimeType = 'audio/webm;codecs=opus';
      state: 'inactive' | 'recording' = 'inactive';
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = 'recording';
      }

      stop() {
        this.state = 'inactive';
        const chunk = new Blob([new Uint8Array(1200)], { type: this.mimeType });
        this.ondataavailable?.({ data: chunk });
        this.onstop?.();
      }
    }

    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
      })
    );

    const onFallback = vi.fn();
    const ctrl = new CloudSpeechController({
      lang: 'en-GH',
      onFallbackToBrowser: onFallback,
    });

    expect(ctrl.start()).toBe(true);

    // Let getUserMedia resolve and VAD loop run past 7500ms chunk cap
    await vi.advanceTimersByTimeAsync(7700);

    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalled();
    expect(ctrl.isListeningWanted()).toBe(false);
    ctrl.dispose();
  });

  it('uploads audio cleanly even when MediaRecorder fires stop events asynchronously after rotation', async () => {
    const stopTrack = vi.fn();
    vi.stubGlobal('navigator', {
      onLine: true,
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: stopTrack }],
        }),
      },
    });

    class AsyncFakeMediaRecorder {
      static isTypeSupported = () => true;
      mimeType = 'audio/webm;codecs=opus';
      state: 'inactive' | 'recording' = 'inactive';
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = 'recording';
      }

      stop() {
        this.state = 'inactive';
        setTimeout(() => {
          const chunk = new Blob([new Uint8Array(1500)], {
            type: this.mimeType,
          });
          this.ondataavailable?.({ data: chunk });
          this.onstop?.();
        }, 15);
      }
    }

    vi.stubGlobal('MediaRecorder', AsyncFakeMediaRecorder);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: 'Can you use the lift?', provider: 'groq' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const onFinal = vi.fn();
    const ctrl = new CloudSpeechController({
      lang: 'en-GH',
      onFinal,
    });

    expect(ctrl.start()).toBe(true);

    // Advance past 7500ms chunk cap + 15ms async stop event + upload microtasks
    await vi.advanceTimersByTimeAsync(7800);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/transcribe');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const uploadedFile = (init.body as FormData).get('file') as Blob | null;
    expect(uploadedFile).not.toBeNull();
    expect(uploadedFile!.size).toBeGreaterThanOrEqual(800);

    expect(onFinal).toHaveBeenCalledWith('Can you use the lift?', 'en-GH');
    ctrl.dispose();
  });
});
