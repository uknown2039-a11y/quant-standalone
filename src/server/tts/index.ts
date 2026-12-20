import crypto from 'crypto';
import fs from 'fs';
import { eq } from 'drizzle-orm';
import { db, withDbRetry } from '../../db/index.ts';
import { ttsAudioCache } from '../../db/schema.ts';
import { ensureStorageDirs, resolveSafePath, TTS_CACHE_DIR } from '../storage.ts';
import { GeminiTtsProvider } from './geminiProvider.ts';
import { isSpeechifyConfigured, SpeechifyTtsProvider } from './speechifyProvider.ts';
import type { TtsProvider } from './types.ts';

const geminiProvider = new GeminiTtsProvider();
const speechifyProvider = new SpeechifyTtsProvider();

const providers = new Map<string, TtsProvider>([
  [geminiProvider.id, geminiProvider],
  [speechifyProvider.id, speechifyProvider],
]);

export function getActiveTtsProviderId(): string {
  return isSpeechifyConfigured() ? speechifyProvider.id : geminiProvider.id;
}

export function getTtsProvider(providerId?: string): TtsProvider {
  if (providerId && providers.has(providerId)) {
    return providers.get(providerId)!;
  }
  return isSpeechifyConfigured() ? speechifyProvider : geminiProvider;
}

const inflightSyntheses = new Map<
  string,
  Promise<{ filePath: string; mimeType: string; sizeBytes: number; durationSec: number }>
>();

function buildCacheKey(providerId: string, voice: string, text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(`${providerId}:${voice}:${normalized}`).digest('hex');
}

function extForMimeType(mimeType: string): string {
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('aac')) return 'aac';
  return 'wav';
}

export async function getOrSynthesizeSpeech(options: {
  text: string;
  voice: string;
  providerId?: string;
}): Promise<{ fullPath: string; mimeType: string; sizeBytes: number; durationSec: number }> {
  ensureStorageDirs();
  const provider = getTtsProvider(options.providerId);
  const requestedVoice = options.voice?.trim() || 'Kore';
  const voice =
    provider.id === 'gemini'
      ? provider.supportedVoices.includes(requestedVoice)
        ? requestedVoice
        : 'Kore'
      : requestedVoice;

  const cacheKey = buildCacheKey(provider.id, voice, options.text);

  // Check DB cache first
  const existing = await withDbRetry(() =>
    db
      .select()
      .from(ttsAudioCache)
      .where(eq(ttsAudioCache.cacheKey, cacheKey))
      .limit(1),
  );

  if (existing[0]) {
    const fullPath = resolveSafePath(TTS_CACHE_DIR, existing[0].filePath);
    if (fs.existsSync(fullPath)) {
      return {
        fullPath,
        mimeType: existing[0].mimeType,
        sizeBytes: existing[0].sizeBytes,
        durationSec: existing[0].durationSec,
      };
    }
  }

  // Deduplicate concurrent requests for the same paragraph + voice
  const pending = inflightSyntheses.get(cacheKey);
  if (pending) {
    const res = await pending;
    return { ...res, fullPath: resolveSafePath(TTS_CACHE_DIR, res.filePath) };
  }

  const job = (async () => {
    let result;
    try {
      result = await provider.synthesize({
        text: options.text,
        voice,
      });
    } catch (err) {
      // Graceful fallback to Gemini TTS if Speechify hits quota/key error while Gemini is available
      if (provider.id === 'speechify' && process.env.GEMINI_API_KEY?.trim()) {
        console.warn(
          `Speechify TTS unavailable (${err instanceof Error ? err.message : String(err)}); falling back to Gemini TTS.`,
        );
        const geminiVoice = geminiProvider.supportedVoices.includes(requestedVoice)
          ? requestedVoice
          : 'Kore';
        result = await geminiProvider.synthesize({
          text: options.text,
          voice: geminiVoice,
        });
      } else {
        throw err;
      }
    }

    const ext = extForMimeType(result.mimeType);
    const relPath = `${cacheKey}.${ext}`;
    const fullPath = resolveSafePath(TTS_CACHE_DIR, relPath);
    fs.writeFileSync(fullPath, result.buffer);

    await withDbRetry(() =>
      db
        .insert(ttsAudioCache)
        .values({
          cacheKey,
          provider: result.provider,
          voice,
          mimeType: result.mimeType,
          filePath: relPath,
          sizeBytes: result.buffer.length,
          durationSec: result.durationSec,
        })
        .onConflictDoUpdate({
          target: ttsAudioCache.cacheKey,
          set: {
            provider: result.provider,
            filePath: relPath,
            sizeBytes: result.buffer.length,
            durationSec: result.durationSec,
            mimeType: result.mimeType,
          },
        }),
    );

    return {
      filePath: relPath,
      mimeType: result.mimeType,
      sizeBytes: result.buffer.length,
      durationSec: result.durationSec,
    };
  })();

  inflightSyntheses.set(cacheKey, job);
  try {
    const res = await job;
    return { ...res, fullPath: resolveSafePath(TTS_CACHE_DIR, res.filePath) };
  } finally {
    inflightSyntheses.delete(cacheKey);
  }
}
