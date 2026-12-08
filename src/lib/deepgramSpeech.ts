import type { SpeechLang } from '../types/caption';
import { isIOS, isStandalonePWA } from './device';
import type { ControllerState, SpeechErrorInfo } from './speech';

export interface DeepgramSpeechControllerOptions {
  lang?: SpeechLang;
  promptHints?: string;
  onInterim?: (text: string) => void;
  onFinal?: (text: string, lang: SpeechLang) => void;
  onStateChange?: (state: ControllerState) => void;
  onError?: (err: SpeechErrorInfo | null) => void;
  onFallback?: (reason: string) => void;
}

interface DeepgramResultsMessage {
  type?: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: {
    alternatives?: Array<{
      transcript?: string;
    }>;
  };
}

const TARGET_SAMPLE_RATE = 16000;
const KEEPALIVE_INTERVAL_MS = 8000;
const KEEPALIVE_IDLE_MS = 5000;
const MAX_RECONNECT_ATTEMPTS = 2;

const WORKLET_PROCESSOR_CODE = `
class PcmChunkProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.targetFrames = 2048;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    for (let i = 0; i < channel.length; i++) {
      this.buffer.push(channel[i]);
    }
    if (this.buffer.length >= this.targetFrames) {
      const out = new Float32Array(this.buffer);
      this.buffer.length = 0;
      this.port.postMessage(out.buffer, [out.buffer]);
    }
    return true;
  }
}
registerProcessor('pcm-chunk-processor', PcmChunkProcessor);
`;

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function isDeepgramStreamingSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof WebSocket !== 'undefined' &&
    getAudioContextCtor() !== null
  );
}

export function parseKeyterms(promptHints: string): string[] {
  const rawParts = promptHints.split(/[\n,]+/);
  const seen = new Set<string>();
  const terms: string[] = [];

  for (const raw of rawParts) {
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 2 || cleaned.length > 40) continue;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    terms.push(cleaned);
    if (terms.length >= 15) break;
  }

  return terms;
}

export function mapSpeechLangToDeepgram(lang: SpeechLang): string {
  switch (lang) {
    case 'en-GB':
      return 'en-GB';
    case 'en-US':
      return 'en-US';
    case 'en-GH':
    default:
      return 'en';
  }
}

export function buildDeepgramListenUrl(
  lang: SpeechLang,
  keyterms: string[]
): string {
  const params = new URLSearchParams({
    model: 'nova-3',
    language: mapSpeechLangToDeepgram(lang),
    encoding: 'linear16',
    sample_rate: String(TARGET_SAMPLE_RATE),
    channels: '1',
    smart_format: 'true',
    punctuate: 'true',
    interim_results: 'true',
    endpointing: '400',
    utterance_end_ms: '1100',
    vad_events: 'true',
  });

  for (const term of keyterms) {
    params.append('keyterm', term);
  }

  return `wss://api.deepgram.com/v1/listen?${params.toString()}`;
}

export function downsampleFloat32ToInt16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = TARGET_SAMPLE_RATE
): Int16Array {
  if (input.length === 0) return new Int16Array(0);

  if (inputSampleRate <= targetSampleRate || inputSampleRate === targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]!));
      out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  return out;
}

export class DeepgramSpeechController {
  private lang: SpeechLang;
  private promptHints: string;
  private onInterim?: (text: string) => void;
  private onFinal?: (text: string, lang: SpeechLang) => void;
  private onStateChange?: (state: ControllerState) => void;
  private onError?: (err: SpeechErrorInfo | null) => void;
  private onFallback?: (reason: string) => void;

  private wantListening = false;
  private disposed = false;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private workletBlobUrl: string | null = null;

  private socket: WebSocket | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private lastAudioSentMs = 0;
  private finalBuffer: string[] = [];
  private consecutiveDrops = 0;
  private sessionSeq = 0;

  constructor(options: DeepgramSpeechControllerOptions = {}) {
    this.lang = options.lang ?? 'en-GH';
    this.promptHints = (options.promptHints ?? '').trim();
    this.onInterim = options.onInterim;
    this.onFinal = options.onFinal;
    this.onStateChange = options.onStateChange;
    this.onError = options.onError;
    this.onFallback = options.onFallback;
  }

  setLang(lang: SpeechLang): void {
    if (this.lang === lang) return;
    this.lang = lang;
    if (this.wantListening && !this.disposed) {
      this.teardownSession(true);
      this.onStateChange?.('restarting');
      void this.startSession();
    }
  }

  setPromptHints(hints: string): void {
    const trimmed = hints.trim();
    if (this.promptHints === trimmed) return;
    this.promptHints = trimmed;
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      const keyterms = parseKeyterms(this.promptHints);
      try {
        this.socket.send(
          JSON.stringify({
            type: 'Configure',
            keyterms,
          })
        );
      } catch {
        // Ignore configure errors on closing socket
      }
    }
  }

  isListeningWanted(): boolean {
    return this.wantListening;
  }

  start(): boolean {
    if (this.disposed) return false;
    if (this.wantListening) return true;

    this.wantListening = true;
    this.consecutiveDrops = 0;
    this.finalBuffer = [];
    this.onError?.(null);

    // Initialize AudioContext inside synchronous tap/click gesture
    this.ensureAudioContext();
    this.onStateChange?.('listening');
    void this.startSession();
    return true;
  }

  stop(): void {
    this.wantListening = false;
    this.flushFinalBuffer();
    this.teardownSession(true);
    this.onInterim?.('');
    this.onStateChange?.('idle');
  }

  dispose(): void {
    this.disposed = true;
    this.wantListening = false;
    this.flushFinalBuffer();
    this.teardownSession(true);
    this.onInterim?.('');
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      return this.audioCtx;
    }
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE });
      this.audioCtx = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      try {
        const ctx = new AudioCtx();
        this.audioCtx = ctx;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        return ctx;
      } catch {
        this.audioCtx = null;
        return null;
      }
    }
  }

  private async startSession(): Promise<void> {
    if (this.disposed || !this.wantListening) return;
    const seq = ++this.sessionSeq;

    // 1. Mint a short-lived temporary JWT token on our server
    let token = '';
    try {
      const tokenRes = await fetch('/api/deepgram-token', {
        method: 'POST',
        cache: 'no-store',
      });
      if (!tokenRes.ok) {
        this.triggerFallback(`Deepgram token returned HTTP ${tokenRes.status}.`);
        return;
      }
      const tokenJson = (await tokenRes.json()) as { token?: string };
      token = (tokenJson.token ?? '').trim();
      if (!token) {
        this.triggerFallback('Missing temporary Deepgram token.');
        return;
      }
    } catch {
      this.triggerFallback('Failed to fetch Deepgram token.');
      return;
    }

    if (this.disposed || !this.wantListening || seq !== this.sessionSeq) return;

    // 2. Acquire microphone audio
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (this.disposed || !this.wantListening || seq !== this.sessionSeq) return;
      const errName = err instanceof Error ? err.name : '';
      const errMsg = err instanceof Error ? err.message : '';
      const isDenied =
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        /permission|denied|not.?allowed|security/i.test(errMsg);

      if (isDenied) {
        this.wantListening = false;
        this.teardownSession(false);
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

      this.triggerFallback('Could not access microphone for streaming.');
      return;
    }

    if (this.disposed || !this.wantListening || seq !== this.sessionSeq) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }

    this.stream = stream;

    // 3. Connect Deepgram Nova-3 WebSocket with bearer JWT subprotocol
    const keyterms = parseKeyterms(this.promptHints);
    const url = buildDeepgramListenUrl(this.lang, keyterms);
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, ['bearer', token]);
    } catch {
      this.triggerFallback('Could not create Deepgram WebSocket.');
      return;
    }

    ws.binaryType = 'arraybuffer';
    this.socket = ws;

    let opened = false;

    ws.onopen = () => {
      if (this.socket !== ws || this.disposed || !this.wantListening) {
        try {
          ws.close();
        } catch {
          // Ignore close error
        }
        return;
      }
      opened = true;
      this.consecutiveDrops = 0;
      this.lastAudioSentMs = Date.now();
      this.onStateChange?.('listening');
      void this.attachAudioPipeline(stream, ws);
      this.startKeepAliveTimer(ws);
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (this.socket !== ws || this.disposed) return;
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as DeepgramResultsMessage;
        this.handleDeepgramMessage(msg);
      } catch {
        // Ignore malformed messages
      }
    };

    ws.onerror = () => {
      if (this.socket !== ws || this.disposed || !this.wantListening) return;
      if (!opened) {
        this.triggerFallback('Deepgram WebSocket failed to connect.');
      }
    };

    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.clearKeepAliveTimer();
      this.detachAudioNodes();
      this.socket = null;

      if (!this.wantListening || this.disposed) return;

      this.flushFinalBuffer();

      if (!opened || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        this.triggerFallback('Deepgram connection closed before opening.');
        return;
      }

      this.consecutiveDrops += 1;
      if (this.consecutiveDrops > MAX_RECONNECT_ATTEMPTS) {
        this.triggerFallback('Deepgram streaming disconnected repeatedly.');
        return;
      }

      this.teardownMediaStream();
      this.onStateChange?.('restarting');
      void this.startSession();
    };
  }

  private async attachAudioPipeline(
    stream: MediaStream,
    ws: WebSocket
  ): Promise<void> {
    const ctx = this.ensureAudioContext();
    if (!ctx || this.socket !== ws || this.disposed || !this.wantListening) {
      return;
    }

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Continue best-effort
      }
    }

    if (this.socket !== ws || this.disposed || !this.wantListening) return;

    const source = ctx.createMediaStreamSource(stream);
    this.sourceNode = source;

    const sendFloat32 = (float32: Float32Array) => {
      if (ws.readyState !== WebSocket.OPEN || !this.wantListening || this.disposed) {
        return;
      }
      const pcm = downsampleFloat32ToInt16(float32, ctx.sampleRate, TARGET_SAMPLE_RATE);
      if (pcm.length === 0) return;
      try {
        ws.send(pcm.buffer);
        this.lastAudioSentMs = Date.now();
      } catch {
        // Ignore send errors if socket is closing
      }
    };

    if (
      ctx.audioWorklet &&
      typeof AudioWorkletNode !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      try {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript',
        });
        const blobUrl = URL.createObjectURL(blob);
        this.workletBlobUrl = blobUrl;
        await ctx.audioWorklet.addModule(blobUrl);

        if (this.socket !== ws || this.disposed || !this.wantListening) return;

        const workletNode = new AudioWorkletNode(ctx, 'pcm-chunk-processor');
        workletNode.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
          if (ev.data) {
            sendFloat32(new Float32Array(ev.data));
          }
        };
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        source.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(ctx.destination);
        this.workletNode = workletNode;
        this.silentGainNode = silentGain;
        return;
      } catch {
        // Fall through to ScriptProcessorNode fallback
      }
    }

    if (typeof ctx.createScriptProcessor === 'function') {
      const scriptNode = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      scriptNode.onaudioprocess = (ev: AudioProcessingEvent) => {
        const channel = ev.inputBuffer.getChannelData(0);
        if (channel) {
          sendFloat32(channel);
        }
      };
      source.connect(scriptNode);
      scriptNode.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.scriptNode = scriptNode;
      this.silentGainNode = silentGain;
    }
  }

  private handleDeepgramMessage(msg: DeepgramResultsMessage): void {
    if (msg.type === 'UtteranceEnd') {
      this.flushFinalBuffer();
      return;
    }

    if (msg.type !== 'Results') return;

    const transcript = (
      msg.channel?.alternatives?.[0]?.transcript ?? ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    if (msg.is_final) {
      if (transcript) {
        this.finalBuffer.push(transcript);
      }

      const wordCount = this.finalBuffer
        .join(' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;

      if (msg.speech_final || wordCount >= 24) {
        this.flushFinalBuffer();
      } else if (this.finalBuffer.length > 0) {
        this.onInterim?.(this.finalBuffer.join(' '));
      }
      return;
    }

    const combined = [...this.finalBuffer, transcript]
      .filter(Boolean)
      .join(' ')
      .trim();
    this.onInterim?.(combined);
  }

  private flushFinalBuffer(): void {
    if (this.finalBuffer.length === 0) return;
    const text = this.finalBuffer.join(' ').replace(/\s+/g, ' ').trim();
    this.finalBuffer = [];
    this.onInterim?.('');
    if (text) {
      this.onFinal?.(text, this.lang);
    }
  }

  private startKeepAliveTimer(ws: WebSocket): void {
    this.clearKeepAliveTimer();
    this.keepAliveTimer = setInterval(() => {
      if (this.socket !== ws || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastAudioSentMs >= KEEPALIVE_IDLE_MS) {
        try {
          ws.send(JSON.stringify({ type: 'KeepAlive' }));
        } catch {
          // Ignore keepalive error
        }
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  private clearKeepAliveTimer(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private triggerFallback(reason: string): void {
    if (!this.wantListening || this.disposed) return;
    this.wantListening = false;
    this.flushFinalBuffer();
    this.teardownSession(false);
    this.onInterim?.('');
    this.onFallback?.(reason);
  }

  private detachAudioNodes(): void {
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      try {
        this.workletNode.disconnect();
      } catch {
        // Ignore
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      this.scriptNode.onaudioprocess = null;
      try {
        this.scriptNode.disconnect();
      } catch {
        // Ignore
      }
      this.scriptNode = null;
    }
    if (this.silentGainNode) {
      try {
        this.silentGainNode.disconnect();
      } catch {
        // Ignore
      }
      this.silentGainNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }
    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {
        // Ignore
      }
      this.workletBlobUrl = null;
    }
  }

  private teardownMediaStream(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      this.stream = null;
    }
  }

  private teardownSession(closeAudioCtx: boolean): void {
    this.clearKeepAliveTimer();
    this.detachAudioNodes();
    this.teardownMediaStream();

    const ws = this.socket;
    this.socket = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'CloseStream' }));
        }
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close();
        }
      } catch {
        // Ignore close errors
      }
    }

    if (closeAudioCtx && this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      void ctx.close().catch(() => {});
    }
  }
}
