import { audioAi } from '../gemini.ts';
import type { TtsProvider, TtsSynthesizeOptions, TtsSynthesizeResult } from './types.ts';

function estimateWavDurationSec(wavBuffer: Buffer): number {
  if (wavBuffer.length < 44) return 0;
  const byteRate = wavBuffer.readUInt32LE(28);
  const dataBytes = Math.max(0, wavBuffer.length - 44);
  if (byteRate > 0) {
    return Number((dataBytes / byteRate).toFixed(2));
  }
  return Number((dataBytes / 48000).toFixed(2));
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|RESOURCE_EXHAUSTED|500|502|503|504|UNAVAILABLE|timeout|ECONNRESET|fetch failed/i.test(
    msg,
  );
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export class GeminiTtsProvider implements TtsProvider {
  readonly id = 'gemini';
  readonly supportedVoices = ['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr'];

  async synthesize(options: TtsSynthesizeOptions): Promise<TtsSynthesizeResult> {
    const voice = this.supportedVoices.includes(options.voice) ? options.voice : 'Kore';
    const cleanText = options.text.trim();
    if (!cleanText) {
      throw new Error('Cannot synthesize empty text.');
    }

    let lastError: unknown;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const interaction = await audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: cleanText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style:
                    options.style ??
                    'Natural, articulate audiobook narrator with calm pacing and clear diction',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: 'en-US',
                voice,
              },
            ],
          },
          store: false,
        });

        const audio = interaction.output_audio;
        if (!audio?.data) {
          throw new Error('TTS engine returned no audio data.');
        }

        const buffer = Buffer.from(audio.data, 'base64');
        return {
          buffer,
          mimeType: audio.mime_type || 'audio/wav',
          durationSec: estimateWavDurationSec(buffer),
          provider: this.id,
        };
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts && isTransientError(err)) {
          const delay = 700 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250);
          await sleep(delay);
          continue;
        }
        throw err;
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Unable to synthesize audio.');
  }
}
