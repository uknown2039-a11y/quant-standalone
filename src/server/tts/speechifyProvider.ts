import type { TtsProvider, TtsSynthesizeOptions, TtsSynthesizeResult } from './types.ts';

const SPEECHIFY_API_BASE = 'https://api.sws.speechify.com';
const MAX_INPUT_CHARS = 1850; // Stay safely under Speechify's ~2,000-char non-streaming cap
const VOICE_CACHE_TTL_MS = 60 * 60 * 1000;

interface SpeechifyVoice {
  id: string;
  display_name?: string;
  gender?: string;
  locale?: string;
  type?: string;
  models?: Array<{ name?: string; languages?: Array<{ locale?: string }> }>;
}

const DEFAULT_FALLBACK_VOICES = ['henry', 'george', 'carly', 'olivia', 'kristy', 'lisa', 'cliff'];

// Map QUANT's built-in voice slots to gender preferences so existing user prefs
// immediately yield 5 distinct natural Speechify voices once SPEECHIFY_API_KEY is added.
const QUANT_VOICE_PREF: Record<string, { gender: 'female' | 'male'; hintNames: string[] }> = {
  Kore: { gender: 'female', hintNames: ['carly', 'olivia', 'kristy', 'harper', 'erin'] },
  Charon: { gender: 'male', hintNames: ['george', 'henry', 'cliff', 'arthur', 'marcus'] },
  Puck: { gender: 'male', hintNames: ['henry', 'nick', 'ryan', 'scott', 'ben'] },
  Fenrir: { gender: 'male', hintNames: ['cliff', 'george', 'geffen', 'michael', 'david'] },
  Zephyr: { gender: 'female', hintNames: ['olivia', 'mia', 'lisa', 'sophia', 'grace'] },
};

let cachedVoices: { fetchedAt: number; voices: SpeechifyVoice[] } | null = null;

export function isSpeechifyConfigured(): boolean {
  return Boolean(process.env.SPEECHIFY_API_KEY?.trim());
}

function getSpeechifyApiKey(): string {
  return (process.env.SPEECHIFY_API_KEY ?? '').trim();
}

function getSpeechifyModel(): string {
  return (process.env.SPEECHIFY_MODEL ?? '').trim() || 'simba-3.5';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function estimateMp3DurationSec(buffer: Buffer, text: string): number {
  // Speechify standard MP3 output is typically ~96-128 kbps (~12-16 KB/s);
  // blend byte size with word count for a reliable estimate.
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const wordEstimate = wordCount > 0 ? wordCount / 2.55 : 0;
  const sizeEstimate = buffer.length > 0 ? buffer.length / 12000 : 0;
  const result = wordEstimate > 0 ? wordEstimate : sizeEstimate;
  return Number(Math.max(0.5, result).toFixed(2));
}

function splitTextForSpeechify(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_INPUT_CHARS) return [trimmed];

  const sentences = trimmed.match(/[^.!?]+(?:[.!?]+\s*|\s*$)/g) ?? [trimmed];
  const chunks: string[] = [];
  let current = '';

  for (const s of sentences) {
    if (s.length > MAX_INPUT_CHARS) {
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
      // Hard split overly long single sentence on word boundary
      let rest = s.trim();
      while (rest.length > MAX_INPUT_CHARS) {
        const cut = rest.lastIndexOf(' ', MAX_INPUT_CHARS);
        const idx = cut > 200 ? cut : MAX_INPUT_CHARS;
        chunks.push(rest.slice(0, idx).trim());
        rest = rest.slice(idx).trim();
      }
      current = rest;
      continue;
    }

    if ((current + s).length <= MAX_INPUT_CHARS) {
      current += s;
    } else {
      if (current.trim()) chunks.push(current.trim());
      current = s;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.length > 0 ? chunks : [trimmed.slice(0, MAX_INPUT_CHARS)];
}

async function fetchSpeechifyVoices(): Promise<SpeechifyVoice[]> {
  const apiKey = getSpeechifyApiKey();
  if (!apiKey) return [];

  if (cachedVoices && Date.now() - cachedVoices.fetchedAt < VOICE_CACHE_TTL_MS) {
    return cachedVoices.voices;
  }

  try {
    const res = await fetch(`${SPEECHIFY_API_BASE}/v1/voices`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) {
      return cachedVoices?.voices ?? [];
    }

    const data = (await res.json()) as unknown;
    const list = Array.isArray(data)
      ? (data as SpeechifyVoice[])
      : Array.isArray((data as { voices?: unknown }).voices)
        ? ((data as { voices: SpeechifyVoice[] }).voices)
        : [];

    if (list.length > 0) {
      cachedVoices = { fetchedAt: Date.now(), voices: list };
      return list;
    }
  } catch (err) {
    console.warn('Speechify voice catalog fetch failed; using fallback mapping:', err);
  }
  return cachedVoices?.voices ?? [];
}

function isEnglishVoice(v: SpeechifyVoice): boolean {
  if (v.locale && /^en/i.test(v.locale)) return true;
  if (v.models?.some((m) => m.languages?.some((l) => l.locale && /^en/i.test(l.locale)))) {
    return true;
  }
  return !v.locale;
}

async function resolveSpeechifyVoiceId(requestedVoice: string): Promise<string> {
  const voices = await fetchSpeechifyVoices();
  const cleanReq = requestedVoice.trim();

  // Direct match against live Speechify catalog
  const direct = voices.find(
    (v) => v.id === cleanReq || v.id.toLowerCase() === cleanReq.toLowerCase(),
  );
  if (direct) return direct.id;

  const englishVoices = voices.filter(isEnglishVoice);
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  const pref = QUANT_VOICE_PREF[cleanReq];
  if (pref && pool.length > 0) {
    for (const hint of pref.hintNames) {
      const match = pool.find(
        (v) =>
          v.id.toLowerCase().includes(hint) ||
          (v.display_name ?? '').toLowerCase().includes(hint),
      );
      if (match) return match.id;
    }

    const byGender = pool.filter((v) => (v.gender ?? '').toLowerCase() === pref.gender);
    if (byGender.length > 0) {
      const slotIndex = Object.keys(QUANT_VOICE_PREF).indexOf(cleanReq);
      return byGender[Math.abs(slotIndex) % byGender.length].id;
    }
  }

  if (pool.length > 0) return pool[0].id;
  return pref?.hintNames[0] ?? DEFAULT_FALLBACK_VOICES[0];
}

async function synthesizeSingleChunk(
  chunk: string,
  voiceId: string,
  apiKey: string,
  model: string,
): Promise<Buffer> {
  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(`${SPEECHIFY_API_BASE}/v1/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          input: chunk,
          voice_id: voiceId,
          model,
          audio_format: 'mp3',
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const summary = body.slice(0, 200).replace(/\s+/g, ' ');
        if (res.status === 401 || res.status === 403) {
          throw new Error('Speechify API key is invalid or unauthorized. Check Settings → Secrets.');
        }
        if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
          const retryHeader = res.headers.get('retry-after');
          const waitMs =
            retryHeader && Number.isFinite(Number(retryHeader))
              ? Math.min(Number(retryHeader) * 1000, 10_000)
              : 700 * Math.pow(2, attempt - 1);
          await sleep(waitMs);
          continue;
        }
        throw new Error(`Speechify TTS failed (${res.status}): ${summary || res.statusText}`);
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as { audio_data?: string };
        if (!data?.audio_data) {
          throw new Error('Speechify returned no audio_data.');
        }
        return Buffer.from(data.audio_data, 'base64');
      }

      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength === 0) {
        throw new Error('Speechify returned empty audio.');
      }
      return Buffer.from(arrayBuf);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/unauthorized|invalid/i.test(msg)) throw err;
      if (attempt < maxAttempts && /timeout|fetch failed|ECONNRESET|429|5\d\d/i.test(msg)) {
        await sleep(700 * Math.pow(2, attempt - 1));
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Speechify TTS failed.');
}

export class SpeechifyTtsProvider implements TtsProvider {
  readonly id = 'speechify';
  readonly supportedVoices = ['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr', ...DEFAULT_FALLBACK_VOICES];

  async synthesize(options: TtsSynthesizeOptions): Promise<TtsSynthesizeResult> {
    const apiKey = getSpeechifyApiKey();
    if (!apiKey) {
      throw new Error('SPEECHIFY_API_KEY is not configured.');
    }
    const cleanText = options.text.trim();
    if (!cleanText) {
      throw new Error('Cannot synthesize empty text.');
    }

    const voiceId = await resolveSpeechifyVoiceId(options.voice);
    const model = getSpeechifyModel();
    const chunks = splitTextForSpeechify(cleanText);

    const buffers: Buffer[] = [];
    for (const chunk of chunks) {
      const buf = await synthesizeSingleChunk(chunk, voiceId, apiKey, model);
      buffers.push(buf);
    }

    const combined = buffers.length === 1 ? buffers[0] : Buffer.concat(buffers);
    return {
      buffer: combined,
      mimeType: 'audio/mpeg',
      durationSec: estimateMp3DurationSec(combined, cleanText),
      provider: this.id,
    };
  }
}
