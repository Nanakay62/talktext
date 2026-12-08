import type { SpeechLang } from '../types/caption';
import { isIOS, isStandalonePWA } from './device';
import type { ControllerState, SpeechErrorInfo } from './speech';

export interface CloudTranscribeStatus {
  available: boolean;
  providers: string[];
  streamingAvailable: boolean;
  batchAvailable: boolean;
}

export interface CloudSpeechControllerOptions {
  lang?: SpeechLang;
  promptHints?: string;
  onInterim?: (text: string) => void;
  onFinal?: (text: string, lang: SpeechLang) => void;
  onStateChange?: (state: ControllerState) => void;
  onError?: (err: SpeechErrorInfo | null) => void;
  onFallbackToBrowser?: (reason: string) => void;
}

interface ActiveSegment {
  recorder: MediaRecorder;
  chunks: BlobPart[];
  shouldUpload: boolean;
  heardSpeech: boolean;
  speechStartMs: number;
  lastSpeechMs: number;
  segmentStartMs: number;
  lang: SpeechLang;
  mimeType: string;
}

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

const VAD_INTERVAL_MS = 80;
const PAUSE_SILENCE_MS = 850;
const MAX_SPEECH_CHUNK_MS = 7500;
const SILENT_RESET_MS = 3500;
const MIN_UPLOAD_BYTES = 800;

const WHISPER_TAG_ARTIFACT_RE =
  /\[(?:BLANK_AUDIO|INAUDIBLE|SILENCE|MUSIC|APPLAUSE|NOISE)\]|\((?:silence|inaudible|music|blank audio)\)/gi;

const HALLUCINATION_ONLY_RE =
  /^(?:thanks? for watching|thank you for watching|subtitles by|amara\.org|please subscribe|like and subscribe)[\s.!?,]*$/i;

let cachedStatus: CloudTranscribeStatus | null = null;
let inFlightStatusPromise: Promise<CloudTranscribeStatus> | null = null;

export function resetCloudStatusCache(): void {
  cachedStatus = null;
  inFlightStatusPromise = null;
}

export async function checkCloudTranscribeStatus(
  forceRefresh = false
): Promise<CloudTranscribeStatus> {
  if (!forceRefresh && cachedStatus) {
    return cachedStatus;
  }
  if (!forceRefresh && inFlightStatusPromise) {
    return inFlightStatusPromise;
  }

  inFlightStatusPromise = (async () => {
    try {
      if (typeof fetch !== 'function') {
        return {
          available: false,
          providers: [],
          streamingAvailable: false,
          batchAvailable: false,
        };
      }
      const res = await fetch('/api/transcribe', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) {
        return {
          available: false,
          providers: [],
          streamingAvailable: false,
          batchAvailable: false,
        };
      }
      const data = (await res.json()) as Partial<CloudTranscribeStatus>;
      const providers = Array.isArray(data?.providers)
        ? data.providers.filter((p): p is string => typeof p === 'string')
        : [];
      const streamingAvailable =
        typeof data?.streamingAvailable === 'boolean'
          ? data.streamingAvailable
          : providers.includes('deepgram');
      const batchAvailable =
        typeof data?.batchAvailable === 'boolean'
          ? data.batchAvailable
          : providers.some((p) => p === 'groq' || p === 'cloudflare');
      const status: CloudTranscribeStatus = {
        available: Boolean(data?.available),
        providers,
        streamingAvailable,
        batchAvailable,
      };
      cachedStatus = status;
      return status;
    } catch {
      return {
        available: false,
        providers: [],
        streamingAvailable: false,
        batchAvailable: false,
      };
    } finally {
      inFlightStatusPromise = null;
    }
  })();

  return inFlightStatusPromise;
}

export function isCloudRecorderSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function pickBestAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore browser quirks checking MIME support
    }
  }
  return '';
}

function uploadFilenameForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) {
    return 'speech.m4a';
  }
  if (lower.includes('ogg') || lower.includes('opus')) {
    return 'speech.ogg';
  }
  if (lower.includes('wav')) {
    return 'speech.wav';
  }
  return 'speech.webm';
}

export function cleanWhisperTranscript(text: string): string {
  const withoutTags = text
    .replace(WHISPER_TAG_ARTIFACT_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!withoutTags) return '';
  if (HALLUCINATION_ONLY_RE.test(withoutTags)) {
    return '';
  }
  return withoutTags;
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export class CloudSpeechController {
  private lang: SpeechLang;
  private promptHints: string;
  private onInterim?: (text: string) => void;
  private onFinal?: (text: string, lang: SpeechLang) => void;
  private onStateChange?: (state: ControllerState) => void;
  private onError?: (err: SpeechErrorInfo | null) => void;
  private onFallbackToBrowser?: (reason: string) => void;

  private wantListening = false;
  private disposed = false;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private timeData: Uint8Array | null = null;
  private vadTimer: ReturnType<typeof setInterval> | null = null;
  private activeSegment: ActiveSegment | null = null;
  private mimeType = '';

  private noiseFloor = 0.004;
  private uploadChain: Promise<void> = Promise.resolve();
  private consecutiveFailures = 0;
  private recentContext = '';

  constructor(options: CloudSpeechControllerOptions = {}) {
    this.lang = options.lang ?? 'en-GH';
    this.promptHints = (options.promptHints ?? '').trim();
    this.onInterim = options.onInterim;
    this.onFinal = options.onFinal;
    this.onStateChange = options.onStateChange;
    this.onError = options.onError;
    this.onFallbackToBrowser = options.onFallbackToBrowser;
  }

  setLang(lang: SpeechLang): void {
    this.lang = lang;
  }

  setPromptHints(hints: string): void {
    this.promptHints = hints.trim();
  }

  isListeningWanted(): boolean {
    return this.wantListening;
  }

  start(): boolean {
    if (this.disposed) return false;
    if (this.wantListening) return true;
    if (!isCloudRecorderSupported()) {
      this.onFallbackToBrowser?.('Audio recording is unavailable on this browser.');
      return false;
    }

    // Create & resume AudioContext synchronously inside the user tap/click gesture
    if (!this.audioCtx) {
      const AudioCtx = getAudioContextCtor();
      if (AudioCtx) {
        try {
          const ctx = new AudioCtx();
          this.audioCtx = ctx;
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
        } catch {
          this.audioCtx = null;
        }
      }
    } else if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }

    this.wantListening = true;
    this.consecutiveFailures = 0;
    this.noiseFloor = 0.004;
    this.onError?.(null);
    this.onStateChange?.('listening');
    void this.beginCapture();
    return true;
  }

  stop(): void {
    this.wantListening = false;
    this.stopMediaResources(true);
    this.onInterim?.('');
    this.onStateChange?.('idle');
  }

  dispose(): void {
    this.disposed = true;
    this.wantListening = false;
    this.stopMediaResources(true);
    this.onInterim?.('');
  }

  private async beginCapture(): Promise<void> {
    if (this.disposed || !this.wantListening) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (this.disposed || !this.wantListening) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      this.stream = stream;
      this.mimeType = pickBestAudioMimeType();

      if (this.audioCtx) {
        try {
          const source = this.audioCtx.createMediaStreamSource(stream);
          const analyser = this.audioCtx.createAnalyser();
          analyser.fftSize = 1024;
          source.connect(analyser);
          this.analyser = analyser;
          this.timeData = new Uint8Array(analyser.fftSize);
          if (this.audioCtx.state === 'suspended') {
            void this.audioCtx.resume().catch(() => {});
          }
        } catch {
          this.analyser = null;
          this.timeData = null;
        }
      }

      this.startSegmentRecorder();
      this.startVadLoop();
    } catch (err) {
      if (this.disposed || !this.wantListening) return;
      this.stopMediaResources(true);

      const errName = err instanceof Error ? err.name : '';
      const errMsg = err instanceof Error ? err.message : '';
      const isDenied =
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        /permission|denied|not.?allowed|security/i.test(errMsg);

      if (isDenied) {
        this.wantListening = false;
        this.onStateChange?.('error');
        const standaloneIos = isIOS() && isStandalonePWA();
        this.onError?.({
          code: 'not-allowed',
          message: standaloneIos
            ? 'Microphone speech is blocked or unavailable in the Home Screen app. Open Adei’s TalkText in Safari instead, or keep typing below.'
            : 'Microphone access was blocked. Allow microphone access in browser settings, or keep typing below.',
          fatal: true,
          isStandaloneIosHint: standaloneIos,
        });
        return;
      }

      this.wantListening = false;
      this.onFallbackToBrowser?.('Could not initialize cloud microphone capture.');
    }
  }

  private startSegmentRecorder(): void {
    if (!this.stream || this.disposed || !this.wantListening) return;

    const options = this.mimeType ? { mimeType: this.mimeType } : undefined;
    const recorder = options
      ? new MediaRecorder(this.stream, options)
      : new MediaRecorder(this.stream);

    const segment: ActiveSegment = {
      recorder,
      chunks: [],
      shouldUpload: false,
      heardSpeech: false,
      speechStartMs: 0,
      lastSpeechMs: 0,
      segmentStartMs: Date.now(),
      lang: this.lang,
      mimeType: recorder.mimeType || this.mimeType || 'audio/webm',
    };

    this.activeSegment = segment;

    // Close over `segment` directly so async ondataavailable / onstop after rotation remain isolated
    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        segment.chunks.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const chunks = segment.chunks;
      segment.chunks = [];

      if (!segment.shouldUpload || chunks.length === 0) {
        return;
      }

      const blob = new Blob(chunks, { type: segment.mimeType });
      if (blob.size < MIN_UPLOAD_BYTES) {
        return;
      }

      this.enqueueUpload(blob, segment.lang, segment.mimeType);
    };

    recorder.start(250);
  }

  private rotateRecorder(upload: boolean): void {
    const prev = this.activeSegment;
    this.activeSegment = null;

    if (prev) {
      prev.shouldUpload = upload && prev.heardSpeech;
      try {
        if (prev.recorder.state !== 'inactive') {
          prev.recorder.stop();
        }
      } catch {
        // Ignore recorder stop errors
      }
    }

    if (this.wantListening && !this.disposed && this.stream) {
      this.startSegmentRecorder();
    }
  }

  private startVadLoop(): void {
    this.clearVadTimer();
    this.vadTimer = setInterval(() => {
      if (!this.wantListening || this.disposed || !this.activeSegment) return;

      const segment = this.activeSegment;
      const now = Date.now();
      const rms = this.measureRms();
      const threshold = Math.max(0.008, this.noiseFloor * 2.0);

      if (rms >= threshold) {
        if (!segment.heardSpeech) {
          segment.heardSpeech = true;
          segment.speechStartMs = now;
        }
        segment.lastSpeechMs = now;
      } else {
        this.noiseFloor = Math.min(0.025, this.noiseFloor * 0.96 + rms * 0.04);
      }

      if (segment.heardSpeech) {
        const silentFor = now - segment.lastSpeechMs;
        const spokenFor = now - segment.speechStartMs;
        if (silentFor >= PAUSE_SILENCE_MS || spokenFor >= MAX_SPEECH_CHUNK_MS) {
          this.rotateRecorder(true);
        }
      } else if (now - segment.segmentStartMs >= SILENT_RESET_MS) {
        this.rotateRecorder(false);
      }
    }, VAD_INTERVAL_MS);
  }

  private measureRms(): number {
    if (
      !this.analyser ||
      !this.timeData ||
      this.audioCtx?.state !== 'running'
    ) {
      if (this.audioCtx?.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      // Fallback when AudioContext is unavailable or suspended so speech still uploads
      return 0.05;
    }
    this.analyser.getByteTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const normalized = (this.timeData[i]! - 128) / 128;
      sumSq += normalized * normalized;
    }
    return Math.sqrt(sumSq / this.timeData.length);
  }

  private enqueueUpload(blob: Blob, lang: SpeechLang, mimeType: string): void {
    this.uploadChain = this.uploadChain.then(() =>
      this.uploadSegment(blob, lang, mimeType)
    );
  }

  private buildPrompt(): string {
    const parts: string[] = [];
    if (this.promptHints) {
      parts.push(this.promptHints);
    }
    if (this.recentContext) {
      parts.push(this.recentContext);
    }
    return parts.join(' ').trim().slice(0, 220);
  }

  private async uploadSegment(
    blob: Blob,
    lang: SpeechLang,
    mimeType: string
  ): Promise<void> {
    if (this.disposed || !this.wantListening) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.triggerFallback('Device went offline.');
      return;
    }

    this.onInterim?.('Transcribing…');
    try {
      const form = new FormData();
      const filename = uploadFilenameForMime(blob.type || mimeType);
      form.append('file', blob, filename);
      form.append('lang', lang);
      const prompt = this.buildPrompt();
      if (prompt) {
        form.append('prompt', prompt);
      }

      const res = await fetch('/api/transcribe', {
        method: 'POST',
        body: form,
      });

      if (!res.ok) {
        if (res.status === 503 || res.status === 429) {
          this.triggerFallback(`Cloud speech returned HTTP ${res.status}.`);
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      }

      const data = (await res.json()) as { text?: string };
      if (this.disposed || !this.wantListening) return;

      this.consecutiveFailures = 0;
      this.onInterim?.('');

      const cleaned = cleanWhisperTranscript(data.text ?? '');
      if (cleaned) {
        this.recentContext = cleaned.slice(-120);
        this.onFinal?.(cleaned, lang);
      }
    } catch {
      if (this.disposed || !this.wantListening) return;
      this.onInterim?.('');
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= 3) {
        this.triggerFallback('Cloud transcription failed repeatedly.');
      }
    }
  }

  private triggerFallback(reason: string): void {
    if (!this.wantListening || this.disposed) return;
    this.wantListening = false;
    this.stopMediaResources(true);
    this.onInterim?.('');
    this.onFallbackToBrowser?.(reason);
  }

  private clearVadTimer(): void {
    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
  }

  private stopMediaResources(discardSegment: boolean): void {
    this.clearVadTimer();

    const seg = this.activeSegment;
    this.activeSegment = null;
    if (seg) {
      seg.shouldUpload = !discardSegment && seg.heardSpeech;
      seg.recorder.ondataavailable = null;
      seg.recorder.onstop = null;
      seg.chunks = [];
      try {
        if (seg.recorder.state !== 'inactive') {
          seg.recorder.stop();
        }
      } catch {
        // Ignore stop errors
      }
    }

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      this.stream = null;
    }

    this.analyser = null;
    this.timeData = null;

    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
