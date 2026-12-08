declare const process: { env: Record<string, string | undefined> };
declare const Buffer:
  | { from(data: ArrayBuffer): { toString(encoding: string): string } }
  | undefined;

const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

const SILENCE_HALLUCINATION_RE =
  /^(?:thanks? for watching|thank you for watching|subtitles by|amara\.org|please subscribe|like and subscribe|you|bye\.?|thank you\.?)[\s.!?,]*$/i;

interface GroqSegment {
  text?: string;
  no_speech_prob?: number;
  avg_logprob?: number;
}

interface GroqVerboseResponse {
  text?: string;
  segments?: GroqSegment[];
}

interface CloudflareAiResponse {
  success?: boolean;
  result?: {
    text?: string;
  };
  errors?: Array<{ message?: string }>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function getConfiguredProviders(): Array<'deepgram' | 'groq' | 'cloudflare'> {
  const providers: Array<'deepgram' | 'groq' | 'cloudflare'> = [];
  if (process.env.DEEPGRAM_API_KEY?.trim()) {
    providers.push('deepgram');
  }
  if (process.env.GROQ_API_KEY?.trim()) {
    providers.push('groq');
  }
  if (
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
    process.env.CLOUDFLARE_API_TOKEN?.trim()
  ) {
    providers.push('cloudflare');
  }
  return providers;
}

function normalizeLanguageCode(rawLang: FormDataEntryValue | null): string {
  if (typeof rawLang !== 'string') return 'en';
  const base = rawLang.trim().split(/[-_]/)[0]?.toLowerCase() ?? '';
  if (/^[a-z]{2}$/.test(base)) {
    return base;
  }
  return 'en';
}

function mimeToFilename(mimeType: string): string {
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

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function extractCleanGroqText(data: GroqVerboseResponse): string {
  const segments = Array.isArray(data.segments) ? data.segments : [];
  if (segments.length === 0) {
    return (data.text ?? '').trim();
  }

  let noSpeechSum = 0;
  let noSpeechCount = 0;
  const kept: string[] = [];

  for (const seg of segments) {
    const noSpeech =
      typeof seg.no_speech_prob === 'number' ? seg.no_speech_prob : 0;
    const avgLogprob =
      typeof seg.avg_logprob === 'number' ? seg.avg_logprob : 0;

    if (typeof seg.no_speech_prob === 'number') {
      noSpeechSum += seg.no_speech_prob;
      noSpeechCount += 1;
    }

    if (noSpeech > 0.65 || avgLogprob < -1.1) {
      continue;
    }

    const piece = (seg.text ?? '').trim();
    if (piece) {
      kept.push(piece);
    }
  }

  const joined = kept.join(' ').replace(/\s+/g, ' ').trim();
  if (!joined) return '';

  const avgNoSpeech = noSpeechCount > 0 ? noSpeechSum / noSpeechCount : 0;
  if (avgNoSpeech > 0.4 && SILENCE_HALLUCINATION_RE.test(joined)) {
    return '';
  }

  return joined;
}

async function transcribeWithGroq(
  audioBlob: Blob,
  filename: string,
  language: string,
  prompt: string,
  apiKey: string,
  model: 'whisper-large-v3' | 'whisper-large-v3-turbo'
): Promise<{ ok: true; text: string } | { ok: false; status: number; message: string }> {
  const form = new FormData();
  form.append('file', audioBlob, filename);
  form.append('model', model);
  form.append('language', language);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (prompt) {
    form.append('prompt', prompt);
  }

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!res.ok) {
    const msg = await res.text().catch(() => `HTTP ${res.status}`);
    return { ok: false, status: res.status, message: msg };
  }

  const data = (await res.json()) as GroqVerboseResponse;
  return { ok: true, text: extractCleanGroqText(data) };
}

async function transcribeWithCloudflare(
  audioBuffer: ArrayBuffer,
  language: string,
  prompt: string,
  accountId: string,
  apiToken: string
): Promise<{ ok: true; text: string } | { ok: false; status: number; message: string }> {
  const base64 = arrayBufferToBase64(audioBuffer);

  const payload: Record<string, unknown> = {
    audio: base64,
    task: 'transcribe',
    language,
  };
  if (prompt) {
    payload.initial_prompt = prompt;
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/openai/whisper-large-v3-turbo`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const msg = await res.text().catch(() => `HTTP ${res.status}`);
    return { ok: false, status: res.status, message: msg };
  }

  const data = (await res.json()) as CloudflareAiResponse;
  const text = (data.result?.text ?? '').replace(/\s+/g, ' ').trim();
  return { ok: true, text };
}

export async function GET(): Promise<Response> {
  const providers = getConfiguredProviders();
  const streamingAvailable = Boolean(process.env.DEEPGRAM_API_KEY?.trim());
  const batchAvailable = Boolean(
    process.env.GROQ_API_KEY?.trim() ||
      (process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
        process.env.CLOUDFLARE_API_TOKEN?.trim())
  );
  return jsonResponse({
    available: providers.length > 0,
    providers,
    streamingAvailable,
    batchAvailable,
  });
}

export async function POST(request: Request): Promise<Response> {
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const cfToken = process.env.CLOUDFLARE_API_TOKEN?.trim();

  if (!groqKey && !(cfAccountId && cfToken)) {
    return jsonResponse(
      {
        error: 'No transcription API configured',
        code: 'unconfigured',
      },
      503
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: 'Invalid multipart form data.' }, 400);
  }

  const fileEntry = formData.get('file');
  if (
    !fileEntry ||
    typeof fileEntry === 'string' ||
    typeof fileEntry.arrayBuffer !== 'function'
  ) {
    return jsonResponse({ error: 'Missing audio file.' }, 400);
  }

  const audioBuffer = await fileEntry.arrayBuffer();
  if (audioBuffer.byteLength <= 0) {
    return jsonResponse({ error: 'Audio file is empty.' }, 400);
  }

  if (audioBuffer.byteLength > MAX_AUDIO_BYTES) {
    return jsonResponse({ error: 'Audio chunk exceeds 5MB limit.' }, 413);
  }

  const baseMime =
    (fileEntry.type || 'audio/webm').split(';')[0]?.trim() || 'audio/webm';
  const filename = mimeToFilename(fileEntry.type || baseMime);
  const cleanBlob = new Blob([audioBuffer], { type: baseMime });

  const language = normalizeLanguageCode(formData.get('lang'));
  const rawPrompt = formData.get('prompt');
  const prompt =
    typeof rawPrompt === 'string' ? rawPrompt.trim().slice(0, 220) : '';

  let lastStatus = 502;
  let lastError = 'Transcription failed.';

  if (groqKey) {
    for (const model of [
      'whisper-large-v3',
      'whisper-large-v3-turbo',
    ] as const) {
      try {
        const result = await transcribeWithGroq(
          cleanBlob,
          filename,
          language,
          prompt,
          groqKey,
          model
        );
        if (result.ok) {
          return jsonResponse({ text: result.text, provider: 'groq' });
        }
        lastStatus = result.status;
        lastError = result.message;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Groq request error';
      }
    }
  }

  if (cfAccountId && cfToken) {
    try {
      const result = await transcribeWithCloudflare(
        audioBuffer,
        language,
        prompt,
        cfAccountId,
        cfToken
      );
      if (result.ok) {
        return jsonResponse({ text: result.text, provider: 'cloudflare' });
      }
      lastStatus = result.status;
      lastError = result.message;
    } catch (err) {
      lastError =
        err instanceof Error ? err.message : 'Cloudflare request error';
    }
  }

  return jsonResponse(
    {
      error: lastError,
      code: 'provider_failed',
    },
    lastStatus === 429 ? 429 : 502
  );
}
