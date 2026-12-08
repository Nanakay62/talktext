import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeechEnginePreference, SpeechLang } from '../types/caption';
import {
  checkCloudTranscribeStatus,
  CloudSpeechController,
  isCloudRecorderSupported,
  type CloudTranscribeStatus,
} from './cloudSpeech';
import {
  DeepgramSpeechController,
  isDeepgramStreamingSupported,
} from './deepgramSpeech';
import {
  getSpeechRecognitionCtor,
  isIOS,
  isStandalonePWA,
  type SpeechRecognitionCtor,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
} from './device';

export type ControllerState = 'idle' | 'listening' | 'restarting' | 'error';

export interface SpeechErrorInfo {
  code: string;
  message: string;
  fatal: boolean;
  isStandaloneIosHint: boolean;
}

export interface SpeechControllerOptions {
  lang?: SpeechLang;
  interimThrottleMs?: number;
  createRecognition?: () => SpeechRecognitionLike | null;
  onInterim?: (text: string) => void;
  onFinal?: (text: string, lang: SpeechLang) => void;
  onStateChange?: (state: ControllerState) => void;
  onError?: (err: SpeechErrorInfo | null) => void;
  onRestartCount?: (count: number) => void;
}

export function mapSpeechError(code: string): SpeechErrorInfo {
  const standaloneIos = isIOS() && isStandalonePWA();
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        code,
        message: standaloneIos
          ? 'Microphone speech is blocked or unavailable in the Home Screen app. Open Adei’s TalkText in Safari instead, or keep typing below.'
          : 'Microphone access was blocked. Allow microphone access in browser settings, or keep typing below.',
        fatal: true,
        isStandaloneIosHint: standaloneIos,
      };
    case 'audio-capture':
      return {
        code,
        message: isIOS()
          ? 'The microphone was briefly busy or interrupted on this iPhone. Tap Resume to listen again, or type below.'
          : 'No working microphone was detected on this device. You can still type below.',
        fatal: false,
        isStandaloneIosHint: false,
      };
    case 'network':
      return {
        code,
        message:
          'Speech recognition needs an internet connection. Typing still works below.',
        fatal: false,
        isStandaloneIosHint: false,
      };
    case 'no-speech':
      return {
        code,
        message: 'Listening — waiting for speech.',
        fatal: false,
        isStandaloneIosHint: false,
      };
    case 'aborted':
      return {
        code,
        message: 'Speech listening paused momentarily.',
        fatal: false,
        isStandaloneIosHint: false,
      };
    default:
      return {
        code,
        message: `Speech recognition error (${code}). You can keep typing below.`,
        fatal: false,
        isStandaloneIosHint: standaloneIos,
      };
  }
}

export class SpeechController {
  private lang: SpeechLang;
  private interimThrottleMs: number;
  private createRecognition: () => SpeechRecognitionLike | null;
  private onInterim?: (text: string) => void;
  private onFinal?: (text: string, lang: SpeechLang) => void;
  private onStateChange?: (state: ControllerState) => void;
  private onError?: (err: SpeechErrorInfo | null) => void;
  private onRestartCount?: (count: number) => void;

  private recognition: SpeechRecognitionLike | null = null;
  private wantListening = false;
  private isStartingOrRunning = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private interimTimer: ReturnType<typeof setTimeout> | null = null;
  private lastInterimSentAt = 0;
  private pendingInterim: string | null = null;
  private lastEmittedInterim = '';
  private consecutiveErrors = 0;
  private restartCount = 0;
  private disposed = false;

  private boundVisibilityHandler: (() => void) | null = null;
  private boundOnlineHandler: (() => void) | null = null;

  constructor(options: SpeechControllerOptions = {}) {
    this.lang = options.lang ?? 'en-GH';
    this.interimThrottleMs = options.interimThrottleMs ?? 333;
    this.createRecognition =
      options.createRecognition ??
      (() => {
        const Ctor: SpeechRecognitionCtor | null = getSpeechRecognitionCtor();
        return Ctor ? new Ctor() : null;
      });
    this.onInterim = options.onInterim;
    this.onFinal = options.onFinal;
    this.onStateChange = options.onStateChange;
    this.onError = options.onError;
    this.onRestartCount = options.onRestartCount;

    if (typeof document !== 'undefined') {
      this.boundVisibilityHandler = () => {
        if (
          document.visibilityState === 'visible' &&
          this.wantListening &&
          !this.isStartingOrRunning
        ) {
          this.scheduleRestart(150);
        }
      };
      document.addEventListener('visibilitychange', this.boundVisibilityHandler);
    }

    if (typeof window !== 'undefined') {
      this.boundOnlineHandler = () => {
        if (this.wantListening && !this.isStartingOrRunning) {
          this.onError?.(null);
          this.scheduleRestart(200);
        }
      };
      window.addEventListener('online', this.boundOnlineHandler);
    }
  }

  public isListeningWanted(): boolean {
    return this.wantListening;
  }

  public setLang(lang: SpeechLang): void {
    if (this.lang === lang) return;
    this.lang = lang;
    if (this.wantListening) {
      this.restartWithCurrentLang();
    }
  }

  public start(): boolean {
    if (this.disposed) return false;
    this.clearRestartTimer();
    this.wantListening = true;
    this.consecutiveErrors = 0;
    this.onError?.(null);
    return this.beginRecognitionSession();
  }

  public stop(): void {
    this.wantListening = false;
    this.consecutiveErrors = 0;
    this.clearRestartTimer();
    this.clearInterimThrottle();
    this.emitInterimImmediate('');
    this.teardownRecognition();
    this.onStateChange?.('idle');
  }

  public dispose(): void {
    this.disposed = true;
    this.stop();
    if (this.boundVisibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener(
        'visibilitychange',
        this.boundVisibilityHandler
      );
      this.boundVisibilityHandler = null;
    }
    if (this.boundOnlineHandler && typeof window !== 'undefined') {
      window.removeEventListener('online', this.boundOnlineHandler);
      this.boundOnlineHandler = null;
    }
  }

  private restartWithCurrentLang(): void {
    this.clearRestartTimer();
    this.teardownRecognition();
    this.scheduleRestart(120);
  }

  private beginRecognitionSession(): boolean {
    if (this.disposed || !this.wantListening) return false;
    if (this.isStartingOrRunning) return true;

    const instance = this.createRecognition();
    if (!instance) {
      this.wantListening = false;
      this.onStateChange?.('error');
      this.onError?.({
        code: 'unsupported',
        message:
          'This browser does not support voice captions. Try Safari on iPhone or Chrome on Android, or type below.',
        fatal: true,
        isStandaloneIosHint: isIOS() && isStandalonePWA(),
      });
      return false;
    }

    instance.continuous = true;
    instance.interimResults = true;
    instance.lang = this.lang;

    instance.onstart = () => {
      if (this.recognition !== instance) return;
      this.isStartingOrRunning = true;
      this.consecutiveErrors = 0;
      this.onError?.(null);
      this.onStateChange?.('listening');
    };

    instance.onresult = (event: SpeechRecognitionEventLike) => {
      if (this.recognition !== instance) return;
      this.handleResult(event);
    };

    instance.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (this.recognition !== instance) return;
      this.handleError(event.error || 'unknown');
    };

    instance.onend = () => {
      if (this.recognition !== instance) return;
      this.isStartingOrRunning = false;
      this.recognition = null;

      if (this.wantListening && !this.disposed) {
        this.restartCount += 1;
        this.onRestartCount?.(this.restartCount);
        this.onStateChange?.('restarting');
        const baseDelay = isIOS() ? 420 : 180;
        const delay =
          this.consecutiveErrors > 0
            ? Math.min(2400, 450 * 2 ** (this.consecutiveErrors - 1))
            : baseDelay;
        this.scheduleRestart(delay);
      } else {
        this.emitInterimImmediate('');
        this.onStateChange?.('idle');
      }
    };

    this.recognition = instance;
    try {
      this.isStartingOrRunning = true;
      instance.start();
      this.onStateChange?.('listening');
      return true;
    } catch (err) {
      this.isStartingOrRunning = false;
      this.recognition = null;
      this.wantListening = false;
      this.onStateChange?.('error');
      const isDenied =
        err instanceof Error &&
        /not.?allowed|permission|security/i.test(err.message);
      this.onError?.(
        isDenied
          ? mapSpeechError('not-allowed')
          : {
              code: 'start-failed',
              message:
                'Could not start microphone automatically. Tap Start / Resume to continue.',
              fatal: true,
              isStandaloneIosHint: isIOS() && isStandalonePWA(),
            }
      );
      return false;
    }
  }

  private handleResult(event: SpeechRecognitionEventLike): void {
    const startIdx = Math.max(0, event.resultIndex ?? 0);
    const interimParts: string[] = [];
    const finalParts: string[] = [];

    for (let i = startIdx; i < event.results.length; i++) {
      const result = event.results[i];
      if (!result || result.length === 0) continue;
      const transcript = result[0]?.transcript ?? '';
      if (!transcript) continue;

      if (result.isFinal) {
        finalParts.push(transcript);
      } else {
        interimParts.push(transcript);
      }
    }

    if (finalParts.length > 0 || interimParts.length > 0) {
      this.consecutiveErrors = 0;
      this.onError?.(null);
    }

    if (finalParts.length > 0) {
      const combinedFinal = finalParts.join(' ').replace(/\s+/g, ' ').trim();
      if (combinedFinal) {
        this.clearInterimThrottle();
        this.emitInterimImmediate('');
        this.onFinal?.(combinedFinal, this.lang);
      }
    }

    const combinedInterim = interimParts.join(' ').replace(/\s+/g, ' ').trim();
    if (combinedInterim) {
      this.queueThrottledInterim(combinedInterim);
    } else if (finalParts.length === 0) {
      this.queueThrottledInterim('');
    }
  }

  private handleError(errorCode: string): void {
    // no-speech and aborted are routine on mobile browsers; let onend auto-restart
    if (errorCode === 'no-speech' || errorCode === 'aborted') {
      return;
    }

    // Ignore transient audio-capture when the tab is backgrounded
    if (
      errorCode === 'audio-capture' &&
      typeof document !== 'undefined' &&
      document.visibilityState !== 'visible'
    ) {
      return;
    }

    const mapped = mapSpeechError(errorCode);

    if (mapped.fatal) {
      this.onError?.(mapped);
      this.wantListening = false;
      this.clearRestartTimer();
      this.teardownRecognition();
      this.onStateChange?.('error');
      return;
    }

    this.consecutiveErrors = Math.min(this.consecutiveErrors + 1, 5);
    const shouldStop =
      this.consecutiveErrors >= 3 ||
      (errorCode === 'network' &&
        typeof navigator !== 'undefined' &&
        !navigator.onLine);

    if (shouldStop) {
      this.onError?.({ ...mapped, fatal: true });
      this.wantListening = false;
      this.clearRestartTimer();
      this.teardownRecognition();
      this.onStateChange?.('error');
    } else if (errorCode !== 'audio-capture') {
      this.onError?.(mapped);
    }
  }

  private queueThrottledInterim(text: string): void {
    const now = Date.now();
    const elapsed = now - this.lastInterimSentAt;

    if (elapsed >= this.interimThrottleMs) {
      this.clearInterimThrottle();
      this.lastInterimSentAt = now;
      this.emitInterimIfChanged(text);
      return;
    }

    this.pendingInterim = text;
    if (!this.interimTimer) {
      const wait = Math.max(10, this.interimThrottleMs - elapsed);
      this.interimTimer = setTimeout(() => {
        this.interimTimer = null;
        if (this.pendingInterim !== null) {
          const next = this.pendingInterim;
          this.pendingInterim = null;
          this.lastInterimSentAt = Date.now();
          this.emitInterimIfChanged(next);
        }
      }, wait);
    }
  }

  private emitInterimImmediate(text: string): void {
    this.pendingInterim = null;
    this.lastInterimSentAt = Date.now();
    this.emitInterimIfChanged(text);
  }

  private emitInterimIfChanged(text: string): void {
    if (text === this.lastEmittedInterim) return;
    this.lastEmittedInterim = text;
    this.onInterim?.(text);
  }

  private clearInterimThrottle(): void {
    if (this.interimTimer) {
      clearTimeout(this.interimTimer);
      this.interimTimer = null;
    }
    this.pendingInterim = null;
  }

  private scheduleRestart(delayMs: number): void {
    this.clearRestartTimer();
    if (!this.wantListening || this.disposed) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.wantListening && !this.disposed) {
        this.beginRecognitionSession();
      }
    }, delayMs);
  }

  private clearRestartTimer(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private teardownRecognition(): void {
    const current = this.recognition;
    this.recognition = null;
    this.isStartingOrRunning = false;
    if (!current) return;

    current.onstart = null;
    current.onresult = null;
    current.onerror = null;
    current.onend = null;

    try {
      current.stop();
    } catch {
      try {
        current.abort();
      } catch {
        // Ignore teardown errors
      }
    }
  }
}

export interface UseSpeechRecognitionOptions {
  lang: SpeechLang;
  engine?: SpeechEnginePreference;
  promptHints?: string;
  onInterim?: (text: string) => void;
  onFinal?: (text: string, lang: SpeechLang) => void;
}

export function useSpeechRecognition({
  lang,
  engine = 'auto',
  promptHints = '',
  onInterim,
  onFinal,
}: UseSpeechRecognitionOptions) {
  const [state, setState] = useState<ControllerState>('idle');
  const [error, setError] = useState<SpeechErrorInfo | null>(null);
  const [restartCount, setRestartCount] = useState(0);
  const [cloudStatus, setCloudStatus] = useState<CloudTranscribeStatus>({
    available: false,
    providers: [],
    streamingAvailable: false,
    batchAvailable: false,
  });
  const [activeEngine, setActiveEngine] = useState<
    'deepgram' | 'whisper' | 'browser'
  >('browser');

  const onInterimRef = useRef(onInterim);
  const onFinalRef = useRef(onFinal);
  onInterimRef.current = onInterim;
  onFinalRef.current = onFinal;

  const langRef = useRef(lang);
  langRef.current = lang;
  const promptHintsRef = useRef(promptHints);
  promptHintsRef.current = promptHints;
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const cloudStatusRef = useRef(cloudStatus);
  cloudStatusRef.current = cloudStatus;

  const wantListeningRef = useRef(false);
  const activeKindRef = useRef<'deepgram' | 'whisper' | 'browser' | null>(null);

  const browserCtrlRef = useRef<SpeechController | null>(null);
  if (!browserCtrlRef.current) {
    browserCtrlRef.current = new SpeechController({
      lang,
      onInterim: (text) => {
        if (activeKindRef.current === 'browser') {
          onInterimRef.current?.(text);
        }
      },
      onFinal: (text, finalLang) => {
        if (activeKindRef.current === 'browser') {
          onFinalRef.current?.(text, finalLang);
        }
      },
      onStateChange: (nextState) => {
        if (activeKindRef.current === 'browser') {
          setState(nextState);
        }
      },
      onError: (err) => {
        if (activeKindRef.current === 'browser') {
          setError(err);
        }
      },
      onRestartCount: setRestartCount,
    });
  }

  const whisperCtrlRef = useRef<CloudSpeechController | null>(null);
  const getWhisperController = useCallback(() => {
    if (!whisperCtrlRef.current) {
      whisperCtrlRef.current = new CloudSpeechController({
        lang: langRef.current,
        promptHints: promptHintsRef.current,
        onInterim: (text) => {
          if (activeKindRef.current === 'whisper') {
            onInterimRef.current?.(text);
          }
        },
        onFinal: (text, finalLang) => {
          if (activeKindRef.current === 'whisper') {
            onFinalRef.current?.(text, finalLang);
          }
        },
        onStateChange: (nextState) => {
          if (activeKindRef.current === 'whisper') {
            setState(nextState);
          }
        },
        onError: (err) => {
          if (activeKindRef.current === 'whisper') {
            setError(err);
          }
        },
        onFallbackToBrowser: () => {
          if (activeKindRef.current !== 'whisper' || !wantListeningRef.current) {
            return;
          }
          activeKindRef.current = 'browser';
          setActiveEngine('browser');
          setError(null);
          browserCtrlRef.current?.start();
        },
      });
    }
    return whisperCtrlRef.current;
  }, []);

  const deepgramCtrlRef = useRef<DeepgramSpeechController | null>(null);
  const getDeepgramController = useCallback(() => {
    if (!deepgramCtrlRef.current) {
      deepgramCtrlRef.current = new DeepgramSpeechController({
        lang: langRef.current,
        promptHints: promptHintsRef.current,
        onInterim: (text) => {
          if (activeKindRef.current === 'deepgram') {
            onInterimRef.current?.(text);
          }
        },
        onFinal: (text, finalLang) => {
          if (activeKindRef.current === 'deepgram') {
            onFinalRef.current?.(text, finalLang);
          }
        },
        onStateChange: (nextState) => {
          if (activeKindRef.current === 'deepgram') {
            setState(nextState);
          }
        },
        onError: (err) => {
          if (activeKindRef.current === 'deepgram') {
            setError(err);
          }
        },
        onFallback: () => {
          if (
            activeKindRef.current !== 'deepgram' ||
            !wantListeningRef.current
          ) {
            return;
          }
          setError(null);
          const canUseWhisper =
            cloudStatusRef.current.batchAvailable &&
            isCloudRecorderSupported() &&
            (typeof navigator === 'undefined' || navigator.onLine);
          if (canUseWhisper) {
            activeKindRef.current = 'whisper';
            setActiveEngine('whisper');
            getWhisperController().start();
          } else {
            activeKindRef.current = 'browser';
            setActiveEngine('browser');
            browserCtrlRef.current?.start();
          }
        },
      });
    }
    return deepgramCtrlRef.current;
  }, [getWhisperController]);

  const startPreferredEngine = useCallback((): boolean => {
    const isOnline = typeof navigator === 'undefined' || navigator.onLine;
    if (engineRef.current === 'auto' && isOnline) {
      if (
        cloudStatusRef.current.streamingAvailable &&
        isDeepgramStreamingSupported()
      ) {
        browserCtrlRef.current?.stop();
        whisperCtrlRef.current?.stop();
        activeKindRef.current = 'deepgram';
        setActiveEngine('deepgram');
        return getDeepgramController().start();
      }

      if (cloudStatusRef.current.batchAvailable && isCloudRecorderSupported()) {
        browserCtrlRef.current?.stop();
        deepgramCtrlRef.current?.stop();
        activeKindRef.current = 'whisper';
        setActiveEngine('whisper');
        return getWhisperController().start();
      }
    }

    deepgramCtrlRef.current?.stop();
    whisperCtrlRef.current?.stop();
    activeKindRef.current = 'browser';
    setActiveEngine('browser');
    return browserCtrlRef.current?.start() ?? false;
  }, [getDeepgramController, getWhisperController]);

  useEffect(() => {
    if (
      engine === 'browser' ||
      (!isDeepgramStreamingSupported() && !isCloudRecorderSupported())
    ) {
      return;
    }
    let cancelled = false;
    void checkCloudTranscribeStatus().then((status) => {
      if (!cancelled) {
        setCloudStatus(status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [engine]);

  useEffect(() => {
    browserCtrlRef.current?.setLang(lang);
    whisperCtrlRef.current?.setLang(lang);
    deepgramCtrlRef.current?.setLang(lang);
  }, [lang]);

  useEffect(() => {
    whisperCtrlRef.current?.setPromptHints(promptHints);
    deepgramCtrlRef.current?.setPromptHints(promptHints);
  }, [promptHints]);

  const prevEngineRef = useRef<SpeechEnginePreference>(engine);
  useEffect(() => {
    if (prevEngineRef.current === engine) return;
    prevEngineRef.current = engine;
    if (!wantListeningRef.current) return;

    browserCtrlRef.current?.stop();
    whisperCtrlRef.current?.stop();
    deepgramCtrlRef.current?.stop();
    startPreferredEngine();
  }, [engine, startPreferredEngine]);

  useEffect(() => {
    const browserCtrl = browserCtrlRef.current;
    return () => {
      wantListeningRef.current = false;
      activeKindRef.current = null;
      browserCtrl?.dispose();
      browserCtrlRef.current = null;
      whisperCtrlRef.current?.dispose();
      whisperCtrlRef.current = null;
      deepgramCtrlRef.current?.dispose();
      deepgramCtrlRef.current = null;
    };
  }, []);

  const start = useCallback(() => {
    wantListeningRef.current = true;
    return startPreferredEngine();
  }, [startPreferredEngine]);

  const stop = useCallback(() => {
    wantListeningRef.current = false;
    activeKindRef.current = null;
    deepgramCtrlRef.current?.stop();
    whisperCtrlRef.current?.stop();
    browserCtrlRef.current?.stop();
    setState('idle');
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return {
    state,
    error,
    restartCount,
    cloudAvailable: cloudStatus.available,
    cloudProviders: cloudStatus.providers,
    activeEngine,
    start,
    stop,
    clearError,
  };
}
