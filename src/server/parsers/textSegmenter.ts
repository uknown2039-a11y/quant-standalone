export interface RawBlock {
  kind: 'heading' | 'subheading' | 'paragraph';
  text: string;
}

export interface ParsedChapter {
  title: string;
  blocks: RawBlock[];
}

export interface ParsedDocument {
  title?: string;
  author?: string;
  usedOcr: boolean;
  cover?: { buffer: Buffer; ext: string; mimeType: string };
  chapters: ParsedChapter[];
}

export const WORDS_PER_MINUTE = 155;
const MAX_PARAGRAPH_CHARS = 1100;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function estimateDurationSec(words: number): number {
  return Math.max(1, Math.round((words / WORDS_PER_MINUTE) * 60));
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

/**
 * Strips null bytes (0x00), invalid control characters, and lone UTF-16 surrogates
 * that PostgreSQL UTF-8 text columns reject on insert.
 */
export function sanitizeForPostgres(text: string): string {
  return text
    .replace(/\u0000/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(
      /([\uD800-\uDBFF])(?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])([\uDC00-\uDFFF])/g,
      '',
    );
}

export function normalizeWhitespace(text: string): string {
  return sanitizeForPostgres(text)
    .replace(/\u00ad/g, '') // remove soft hyphens
    .replace(/\ufb01/g, 'fi') // fix PDF ligatures
    .replace(/\ufb02/g, 'fl')
    .replace(/\ufb00/g, 'ff')
    .replace(/\ufb03/g, 'ffi')
    .replace(/\ufb04/g, 'ffl')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\t\f\v]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    // Repair unnecessary spaces inside parentheses/brackets and before punctuation
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\[\s+/g, '[')
    .replace(/\s+\]/g, ']')
    .replace(/\s+([.,;:!?])/g, '$1')
    // Tighten spaces before function/math call parens like "rank (i)" -> "rank(i)"
    .replace(
      /\b(rank|sign|log|ln|exp|sin|cos|tan|abs|min|max|var|cov|corr|std|mean|sum|avg|sqrt|pdf|cdf)\s+\(/gi,
      '$1(',
    )
    // Repair common split ligature words from older PDFs (prefixed forms first so "de fi ne" -> "define", not "de fine")
    .replace(/\b(de|re|con|in|pro|bene|speci|signi|ef|suf|arti|certi|classi|identi|mod|veri|noti|justi|simpli|quali|quanti)\s+(fi)\s*([a-z]{1,})\b/gi, '$1$2$3')
    .replace(/\b(di|e|o|a|su)\s+(ff)\s*([a-z]{2,})\b/gi, '$1$2$3')
    .replace(/\b(o|e|su|a)\s+(ffi)\s*([a-z]{2,})\b/gi, '$1$2$3')
    .replace(/\b(in|re|over|under|work)\s+(fl)\s*([a-z]{2,})\b/gi, '$1$2$3')
    .replace(
      /\b(fi)\s+(rst|rstly|nd|nds|nding|ne|ned|nes|nally|nal|nance|nancial|le|les|ll|lled|lm|lter|lters|rm|rms|sh|eld|elds|gure|gures|ve|x|xed|xing|t|ts|tted|tting|re|ght|nely)\b/gi,
      '$1$2',
    )
    .replace(/\b(fl)\s+(ow|ows|owing|at|ag|ex|oor|uctuat\w*|y|ies|uid)\b/gi, '$1$2')
    .trim();
}

/**
 * Rejoins words hyphenated across line breaks (e.g. "infor-\nmation" -> "information")
 * while keeping real compound hyphens intact when followed by uppercase/digits.
 */
export function dehyphenateLines(lines: string[]): string {
  if (lines.length === 0) return '';
  let result = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (!result) {
      result = line;
      continue;
    }
    if (/[a-zA-Z]-$/.test(result) && /^[a-z]/.test(line)) {
      result = result.slice(0, -1) + line;
    } else if (/[a-zA-Z]\u2010$/.test(result) && /^[a-z]/.test(line)) {
      result = result.slice(0, -1) + line;
    } else {
      result = `${result} ${line}`;
    }
  }
  return normalizeWhitespace(result).replace(/([a-zA-Z])-\s+([a-z]{2,})/g, '$1$2');
}

export function splitLongTextForTts(text: string, maxChars: number = MAX_PARAGRAPH_CHARS): string[] {
  const clean = normalizeWhitespace(text).replace(/\n+/g, ' ');
  if (clean.length <= maxChars) return clean ? [clean] : [];

  const sentences = clean.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|\s*$)/g) ?? [clean];
  const chunks: string[] = [];
  let current = '';

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if ((current + ' ' + sentence).trim().length <= maxChars) {
      current = current ? `${current} ${sentence}` : sentence;
    } else {
      if (current) chunks.push(current);
      if (sentence.length <= maxChars) {
        current = sentence;
      } else {
        const words = sentence.split(' ');
        let part = '';
        for (const w of words) {
          if ((part + ' ' + w).trim().length <= maxChars) {
            part = part ? `${part} ${w}` : w;
          } else {
            if (part) chunks.push(part);
            part = w;
          }
        }
        current = part;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

const CHAPTER_HEADING_REGEX =
  /^(?:(?:chapter|chap\.?|book|part|section|act|unit|module|lecture|lesson)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b[\s:.\-–—]*.*|prologue|epilogue|preface|foreword|introduction|conclusion|afterword|acknowledg(?:e)?ments|appendix(?:\s+[a-z0-9]+)?)$/i;

export function looksLikeChapterHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 110) return false;
  if (CHAPTER_HEADING_REGEX.test(trimmed)) return true;
  if (/^(?:\d{1,3}|[IVX]{1,5})[.)]\s+[A-Z][^\n]{2,80}$/.test(trimmed) && !trimmed.endsWith('.')) {
    return true;
  }
  if (
    trimmed.length >= 4 &&
    trimmed.length <= 60 &&
    /[A-Z]/.test(trimmed) &&
    trimmed === trimmed.toUpperCase() &&
    !/[.,;!?]$/.test(trimmed) &&
    trimmed.split(/\s+/).length <= 8
  ) {
    return true;
  }
  return false;
}

export function extractBlocksFromHtml(html: string): RawBlock[] {
  const sanitized = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const blocks: RawBlock[] = [];
  const blockRegex = /<(h[1-6]|p|li|blockquote|div)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(sanitized)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];
    if (tag === 'div' && /<(h[1-6]|p|li|blockquote|div)\b/i.test(inner)) {
      continue;
    }
    const text = normalizeWhitespace(
      decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')),
    ).replace(/\n+/g, ' ');
    if (!text) continue;

    if (tag === 'h1' || tag === 'h2') {
      blocks.push({ kind: 'heading', text });
    } else if (tag === 'h3' || tag === 'h4') {
      blocks.push({ kind: 'subheading', text });
    } else {
      for (const chunk of splitLongTextForTts(text)) {
        blocks.push({ kind: 'paragraph', text: chunk });
      }
    }
  }

  if (blocks.length === 0) {
    const plain = normalizeWhitespace(decodeHtmlEntities(sanitized.replace(/<[^>]+>/g, '\n')));
    return segmentPlainTextIntoBlocks(plain);
  }
  return blocks;
}

function endsWithFullStop(text: string): boolean {
  return /[.!?]["'”’)\]]*$/.test(text.trim());
}

function isOrphanFragment(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (/^[.,;:!?]+$/.test(t)) return true;
  if (/^\(\d+(?:\.\d+)?\)$/.test(t)) return true; // e.g. "(1.3)"
  return t.length <= 2 && /^[a-zA-Z0-9∑∫∏√±=+\-−/*_^{}()[\]]+$/.test(t);
}

/**
 * Merges consecutive paragraph blocks so a new line/paragraph only starts after a fullstop
 * (or at headings/subheadings), eliminating broken formula fragments like lone "n", "s", ".", "(1.3)", "i".
 */
function mergeUntilFullStop(blocks: RawBlock[]): RawBlock[] {
  const merged: RawBlock[] = [];

  for (const block of blocks) {
    if (block.kind !== 'paragraph') {
      merged.push(block);
      continue;
    }

    const text = normalizeWhitespace(block.text);
    if (!text) continue;

    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    if (prev && prev.kind === 'paragraph') {
      const orphan = isOrphanFragment(text);
      const prevUnfinished = !endsWithFullStop(prev.text);

      // Absorb orphan formula/punctuation fragments or unfinished lines (unless block grows too large for TTS)
      if (orphan || (prevUnfinished && prev.text.length + text.length + 1 <= MAX_PARAGRAPH_CHARS)) {
        const noSpaceBefore = /^[.,;:!?)\]}]/.test(text);
        prev.text = normalizeWhitespace(
          noSpaceBefore ? `${prev.text}${text}` : `${prev.text} ${text}`,
        );
        continue;
      }
    }

    merged.push({ kind: 'paragraph', text });
  }

  // Final cleanup pass: ensure chunks split cleanly for TTS and drop stray 1-char punctuation blocks
  const finalBlocks: RawBlock[] = [];
  for (const b of merged) {
    if (b.kind !== 'paragraph') {
      finalBlocks.push(b);
      continue;
    }
    if (/^[.,;:!?]+$/.test(b.text.trim())) continue;
    for (const chunk of splitLongTextForTts(b.text)) {
      finalBlocks.push({ kind: 'paragraph', text: normalizeWhitespace(chunk) });
    }
  }
  return finalBlocks;
}

export function segmentPlainTextIntoBlocks(rawText: string): RawBlock[] {
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!text) return [];

  const rawParagraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const rawBlocks: RawBlock[] = [];
  for (const raw of rawParagraphs) {
    const lines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    // Filter lone page numbers (e.g. "42" or "- 14 -")
    if (lines.length === 1 && /^[-–—\s]*\d{1,4}[-–—\s]*$/.test(lines[0])) {
      continue;
    }

    if (lines.length > 1 && looksLikeChapterHeading(lines[0])) {
      rawBlocks.push({ kind: 'heading', text: normalizeWhitespace(lines[0]) });
      const body = dehyphenateLines(lines.slice(1));
      if (body) rawBlocks.push({ kind: 'paragraph', text: body });
      continue;
    }

    const joined = dehyphenateLines(lines);
    if (!joined) continue;

    if (lines.length === 1 && looksLikeChapterHeading(joined) && !isOrphanFragment(joined)) {
      rawBlocks.push({ kind: 'heading', text: joined });
    } else {
      rawBlocks.push({ kind: 'paragraph', text: joined });
    }
  }
  return mergeUntilFullStop(rawBlocks);
}

export function organizeBlocksIntoChapters(
  blocks: RawBlock[],
  fallbackTitle: string = 'Full Text',
): ParsedChapter[] {
  if (blocks.length === 0) {
    return [{ title: fallbackTitle, blocks: [] }];
  }

  const chapters: ParsedChapter[] = [];
  let current: ParsedChapter | null = null;

  for (const block of blocks) {
    const isChapterBreak =
      block.kind === 'heading' &&
      (CHAPTER_HEADING_REGEX.test(block.text) || block.text.length <= 95);

    if (isChapterBreak) {
      if (
        current &&
        current.blocks.length === 1 &&
        current.blocks[0].kind === 'heading' &&
        current.title.length < 40 &&
        block.text.length < 80
      ) {
        current.title = `${current.title}: ${block.text}`;
        current.blocks[0] = { kind: 'heading', text: current.title };
        continue;
      }
      if (current && current.blocks.length > 0) {
        chapters.push(current);
      }
      current = {
        title: block.text.slice(0, 120),
        blocks: [block],
      };
    } else {
      if (!current) {
        current = { title: 'Opening', blocks: [] };
      }
      current.blocks.push(block);
    }
  }

  if (current && current.blocks.length > 0) {
    chapters.push(current);
  }

  if (chapters.length === 1) {
    const totalWords = chapters[0].blocks.reduce((sum, b) => sum + countWords(b.text), 0);
    if (totalWords > 4500 && chapters[0].blocks.length > 12) {
      const targetWordsPerSection = Math.max(
        1800,
        Math.ceil(totalWords / Math.ceil(totalWords / 2500)),
      );
      const sectioned: ParsedChapter[] = [];
      let secBlocks: RawBlock[] = [];
      let secWords = 0;
      let secIndex = 1;
      for (const b of chapters[0].blocks) {
        secBlocks.push(b);
        secWords += countWords(b.text);
        if (secWords >= targetWordsPerSection) {
          sectioned.push({ title: `Section ${secIndex}`, blocks: secBlocks });
          secBlocks = [];
          secWords = 0;
          secIndex++;
        }
      }
      if (secBlocks.length > 0) {
        sectioned.push({ title: `Section ${secIndex}`, blocks: secBlocks });
      }
      return sectioned;
    }
    if (chapters[0].title === 'Opening') {
      chapters[0].title = fallbackTitle;
    }
  }

  return chapters;
}
