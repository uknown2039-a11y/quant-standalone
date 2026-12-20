import { ai } from '../gemini.ts';
import type { ParsedChapter, RawBlock } from './textSegmenter.ts';

const OPENROUTER_CHUNK_CHARS = 5_000;
const GEMINI_CHUNK_CHARS = 6_500;
const MAX_CHUNKS_PER_RUN = 8;
const MAX_RUN_MS = 35_000; // Hard wall-clock cap so formatting never stalls for minutes
const MIN_RETENTION_RATIO = 0.72;

// Prefer flash-lite first for speed (near-zero thinking overhead), fall back to gemini-helium
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;
const DEFAULT_OPENROUTER_MODEL = 'openrouter/free';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const OPENROUTER_TIMEOUT_MS = 18_000;
const GEMINI_TIMEOUT_MS = 20_000;

export function hasAiFormatterConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim());
}

function getOpenRouterApiKey(): string {
  return (process.env.OPENROUTER_API_KEY ?? '').trim();
}

function getOpenRouterModel(): string {
  const raw = (process.env.OPENROUTER_MODEL ?? '').trim();
  return raw || DEFAULT_OPENROUTER_MODEL;
}

const SYSTEM_INSTRUCTION =
  'You are a fast, exact book text formatter. Fix PDF/OCR extraction artifacts: ' +
  'rejoin broken or half-cut words (e.g., "in formation" -> "information", "con- nect" -> "connect"), ' +
  'repair stray mid-sentence line breaks, drop lone page numbers/headers, and separate paragraphs with a blank line. ' +
  'Preserve any marker lines like <<<QUANT_CH_SPLIT_0>>> EXACTLY unchanged on their own line. ' +
  'RULES: Keep EVERY sentence and original wording. Do NOT summarize, omit, or add commentary. Output ONLY the cleaned text.';

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return /429|rate limit|resource_exhausted/i.test(String(err));
  }
  const e = err as { status?: number; statusCode?: number; name?: string; message?: string };
  if (e.status === 429 || e.statusCode === 429 || e.name === 'RateLimitError') return true;
  return /429|rate limit|resource_exhausted|quota/i.test(e.message ?? '');
}

/**
 * Fast heuristic to skip already-clean passages so AI time & quota are spent
 * only on text that actually shows PDF/OCR breakage.
 */
function needsAiCleanup(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 40) return false;

  // Hyphen split inside a line (e.g. "infor- mation")
  if (/[a-zA-Z]-\s+[a-z]/.test(trimmed)) return true;
  // Stray single-letter consonant split before lowercase letters (e.g. "t he", "w ord")
  if (/(?:^|\s)[bcdfghjklmnpqrstvwxyz]\s+[a-z]{2,}/i.test(trimmed)) return true;
  // Multiple consecutive whitespace/weird glyph breaks
  if (/[ \t]{2,}/.test(trimmed)) return true;
  // Mid-sentence single newlines (broken PDF lines)
  if (/[a-z,;:]\n[a-z]/.test(trimmed)) return true;
  // Lone page number lines
  if (/^\s*\d{1,4}\s*$/m.test(trimmed)) return true;
  // Ligature / replacement characters
  if (/[\uFFFD\u00AD\uFB00-\uFB04]/.test(trimmed)) return true;

  // Average word length unusually short (< 3.7 chars) often indicates kerning-split words
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 25) {
    const avgLen = words.reduce((sum, w) => sum + w.length, 0) / words.length;
    if (avgLen < 3.7) return true;
  }

  return false;
}

function validateCleanedOutput(original: string, rawOutput: string): string {
  const cleaned = rawOutput.trim();
  if (!cleaned) return original;
  if (cleaned.length < original.length * MIN_RETENTION_RATIO) {
    return original;
  }
  return cleaned;
}

interface CallOutcome {
  text: string | null;
  rateLimited: boolean;
}

async function callOpenRouterFast(chunk: string): Promise<CallOutcome> {
  const apiKey = getOpenRouterApiKey();
  if (!apiKey) return { text: null, rateLimited: false };

  const model = getOpenRouterModel();
  const referer = (process.env.APP_URL ?? '').trim() || 'http://localhost:3000';

  try {
    const res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': referer,
        'X-Title': 'QUANT',
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: SYSTEM_INSTRUCTION },
          { role: 'user', content: chunk },
        ],
      }),
      signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
    });

    if (res.status === 429) {
      return { text: null, rateLimited: true };
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`OpenRouter formatting skipped (${res.status}): ${errBody.slice(0, 140)}`);
      return { text: null, rateLimited: false };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    };
    const rawContent = data?.choices?.[0]?.message?.content;
    const text =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent
              .filter((p) => p && typeof p.text === 'string')
              .map((p) => p.text)
              .join('')
          : '';

    return { text: validateCleanedOutput(chunk, text), rateLimited: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`OpenRouter formatting skipped: ${message}`);
    return { text: null, rateLimited: false };
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callGeminiFast(
  chunk: string,
  rateLimitedModels: Set<string>,
): Promise<CallOutcome> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return { text: null, rateLimited: false };
  }

  let sawRateLimit = false;
  for (const model of GEMINI_MODELS) {
    if (rateLimitedModels.has(model)) {
      sawRateLimit = true;
      continue;
    }

    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model,
          system_instruction: SYSTEM_INSTRUCTION,
          input: chunk,
          generation_config: { thinking_level: 'minimal' },
          store: false,
        }),
        GEMINI_TIMEOUT_MS,
      );
      return {
        text: validateCleanedOutput(chunk, interaction.output_text ?? ''),
        rateLimited: false,
      };
    } catch (err) {
      if (isRateLimitError(err)) {
        sawRateLimit = true;
        rateLimitedModels.add(model);
        continue;
      }
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`AI formatting skipped (${model}): ${message}`);
      return { text: null, rateLimited: false };
    }
  }

  return { text: null, rateLimited: sawRateLimit };
}

async function formatChunkFast(
  chunk: string,
  rateLimitedModels: Set<string>,
): Promise<CallOutcome> {
  // Always prefer OpenRouter when configured
  if (getOpenRouterApiKey() && !rateLimitedModels.has('openrouter')) {
    const orOutcome = await callOpenRouterFast(chunk);
    if (orOutcome.text !== null) return orOutcome;
    if (orOutcome.rateLimited) rateLimitedModels.add('openrouter');
  }
  return callGeminiFast(chunk, rateLimitedModels);
}

function splitIntoChunks(rawText: string, maxChars: number): string[] {
  const paragraphs = rawText.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) continue;
    if ((current + '\n\n' + p).length <= maxChars) {
      current = current ? `${current}\n\n${p}` : p;
    } else {
      if (current) chunks.push(current);
      if (p.length <= maxChars) {
        current = p;
      } else {
        const sentences = p.match(/[^.!?]+(?:[.!?]+\s*|\s*$)/g) ?? [p];
        let sub = '';
        for (const s of sentences) {
          if ((sub + s).length <= maxChars) {
            sub += s;
          } else {
            if (sub.trim()) chunks.push(sub.trim());
            sub = s;
          }
        }
        current = sub.trim();
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function runWithConcurrency(
  total: number,
  concurrency: number,
  deadlineMs: number,
  worker: (index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (cursor < total) {
      if (Date.now() >= deadlineMs) return;
      const idx = cursor++;
      await worker(idx);
    }
  });
  await Promise.all(runners);
}

export async function formatRawTextWithAi(
  rawText: string,
  onProgress?: (stage: string) => Promise<void> | void,
): Promise<string> {
  if (!hasAiFormatterConfigured()) return rawText;
  const trimmed = rawText.trim();
  if (!trimmed) return rawText;

  const usingOpenRouter = Boolean(getOpenRouterApiKey());
  const maxChars = usingOpenRouter ? OPENROUTER_CHUNK_CHARS : GEMINI_CHUNK_CHARS;
  const concurrency = usingOpenRouter ? 4 : 2;

  const chunks = splitIntoChunks(trimmed, maxChars);
  const formattedChunks = [...chunks];
  const candidateIndices = chunks
    .map((c, idx) => (needsAiCleanup(c) ? idx : -1))
    .filter((idx) => idx >= 0)
    .slice(0, MAX_CHUNKS_PER_RUN);

  if (candidateIndices.length === 0) return rawText;

  const rateLimitedModels = new Set<string>();
  const deadlineMs = Date.now() + MAX_RUN_MS;
  let completed = 0;

  if (onProgress) {
    await onProgress(`Formatting text with AI (0/${candidateIndices.length})…`);
  }

  await runWithConcurrency(candidateIndices.length, concurrency, deadlineMs, async (pos) => {
    const idx = candidateIndices[pos];
    const outcome = await formatChunkFast(chunks[idx], rateLimitedModels);
    if (outcome.text !== null) {
      formattedChunks[idx] = outcome.text;
    }
    completed++;
    if (onProgress) {
      await onProgress(`Formatting text with AI (${completed}/${candidateIndices.length})…`);
    }
  });

  return formattedChunks.join('\n\n');
}

export async function formatChapterBlocksWithAi(
  chapters: ParsedChapter[],
  onProgress?: (stage: string) => Promise<void> | void,
): Promise<ParsedChapter[]> {
  if (!hasAiFormatterConfigured() || chapters.length === 0) return chapters;

  const usingOpenRouter = Boolean(getOpenRouterApiKey());
  const maxChars = usingOpenRouter ? OPENROUTER_CHUNK_CHARS : GEMINI_CHUNK_CHARS;
  const concurrency = usingOpenRouter ? 4 : 2;

  const updated: ParsedChapter[] = chapters.map((ch) => ({
    title: ch.title,
    blocks: [...ch.blocks],
  }));

  const chapterBodies = chapters.map((ch) =>
    ch.blocks
      .filter((b) => b.kind !== 'heading')
      .map((b) => b.text)
      .join('\n\n'),
  );

  // Build compact batches of ONLY chapters that actually look like they need cleanup
  const batches: number[][] = [];
  let currentBatch: number[] = [];
  let currentLen = 0;

  for (let i = 0; i < chapters.length; i++) {
    const body = chapterBodies[i];
    if (!needsAiCleanup(body)) continue;

    if (currentBatch.length > 0 && currentLen + body.length + 60 > maxChars) {
      batches.push(currentBatch);
      currentBatch = [];
      currentLen = 0;
    }

    if (body.length > maxChars) {
      batches.push([i]);
    } else {
      currentBatch.push(i);
      currentLen += body.length + 60;
    }
  }
  if (currentBatch.length > 0) batches.push(currentBatch);

  // If every chapter looked clean already, still format the first few chunks when the user
  // explicitly pressed "Format AI" so the action visibly runs.
  if (batches.length === 0) {
    for (let i = 0; i < Math.min(chapters.length, 3); i++) {
      if (chapterBodies[i].length >= 40) batches.push([i]);
    }
  }

  const activeBatches = batches.slice(0, MAX_CHUNKS_PER_RUN);
  if (activeBatches.length === 0) return chapters;

  const rateLimitedModels = new Set<string>();
  const deadlineMs = Date.now() + MAX_RUN_MS;
  let completed = 0;

  if (onProgress) {
    await onProgress(`Formatting text with AI (0/${activeBatches.length})…`);
  }

  await runWithConcurrency(activeBatches.length, concurrency, deadlineMs, async (bIdx) => {
    const indices = activeBatches[bIdx];

    if (indices.length === 1) {
      const chIdx = indices[0];
      const chunks = splitIntoChunks(chapterBodies[chIdx], maxChars);
      const outChunks = [...chunks];
      const limit = Math.min(chunks.length, 2); // Keep each oversized chapter snappy

      for (let c = 0; c < limit; c++) {
        if (Date.now() >= deadlineMs) break;
        const outcome = await formatChunkFast(chunks[c], rateLimitedModels);
        if (outcome.text !== null) {
          outChunks[c] = outcome.text;
        } else if (outcome.rateLimited) {
          break;
        }
      }

      const cleanedParas = outChunks
        .join('\n\n')
        .split(/\n{2,}/)
        .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
        .filter(Boolean);

      if (cleanedParas.length > 0) {
        const newBlocks: RawBlock[] = [];
        const headingBlock = chapters[chIdx].blocks.find((b) => b.kind === 'heading');
        if (headingBlock) newBlocks.push(headingBlock);
        for (const p of cleanedParas) newBlocks.push({ kind: 'paragraph', text: p });
        updated[chIdx] = { title: chapters[chIdx].title, blocks: newBlocks };
      }
    } else {
      const token = `QUANT_CH_SPLIT_${bIdx}`;
      const combined = indices
        .map((chIdx, pos) =>
          pos === 0 ? chapterBodies[chIdx] : `<<<${token}_${pos}>>>\n\n${chapterBodies[chIdx]}`,
        )
        .join('\n\n');

      const outcome = await formatChunkFast(combined, rateLimitedModels);
      if (outcome.text !== null) {
        const parts = outcome.text.split(new RegExp(`<<<${token}_\\d+>>>`, 'g')).map((s) => s.trim());
        if (parts.length === indices.length) {
          for (let pos = 0; pos < indices.length; pos++) {
            const chIdx = indices[pos];
            const cleanedParas = parts[pos]
              .split(/\n{2,}/)
              .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
              .filter(Boolean);
            if (cleanedParas.length === 0) continue;
            const newBlocks: RawBlock[] = [];
            const headingBlock = chapters[chIdx].blocks.find((b) => b.kind === 'heading');
            if (headingBlock) newBlocks.push(headingBlock);
            for (const p of cleanedParas) newBlocks.push({ kind: 'paragraph', text: p });
            updated[chIdx] = { title: chapters[chIdx].title, blocks: newBlocks };
          }
        }
      }
    }

    completed++;
    if (onProgress) {
      await onProgress(`Formatting text with AI (${completed}/${activeBatches.length})…`);
    }
  });

  return updated;
}
