import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ai } from '../gemini.ts';
import {
  normalizeWhitespace,
  organizeBlocksIntoChapters,
  segmentPlainTextIntoBlocks,
  type ParsedDocument,
  type RawBlock,
} from './textSegmenter.ts';

interface PdfTextItem {
  str?: string;
  transform?: number[];
  height?: number;
  width?: number;
  hasEOL?: boolean;
}

function isUnicodeLigature(str: string): boolean {
  return /[\ufb00-\ufb04]/.test(str);
}

/**
 * Joins PDF text fragments using real horizontal glyph gaps so split kerning runs
 * (like ["in", "tell", "igent"]) and ligature glyphs (like ["ﬁ", "rst"]) stay whole words.
 */
function joinLinePartsByGap(
  parts: Array<{ x: number; width: number; height: number; text: string }>,
): string {
  if (parts.length === 0) return '';
  parts.sort((a, b) => a.x - b.x);

  let out = '';
  let prevEndX: number | null = null;
  let prevEndedWithLigature = false;
  let prevRawTrimmed = '';

  for (const part of parts) {
    const rawChunk = part.text;
    if (!rawChunk) continue;

    const chunk = rawChunk
      .replace(/\u00ad/g, '')
      .replace(/\ufb01/g, 'fi')
      .replace(/\ufb02/g, 'fl')
      .replace(/\ufb00/g, 'ff')
      .replace(/\ufb03/g, 'ffi')
      .replace(/\ufb04/g, 'ffl');

    if (prevEndX !== null && out.length > 0) {
      const gap = part.x - prevEndX;
      const h = part.height > 0 ? part.height : 11;
      const charWidthEst = h * 0.44;
      const alreadySpaced = /\s$/.test(out) || /^\s/.test(chunk);

      // Never insert a space right after a ligature glyph (fixes "fi rst" -> "first", "fl ow" -> "flow")
      // or inside brackets/before punctuation (fixes "( i)" -> "(i)", "rank ( i)" -> "rank(i)").
      const afterOpenBracket = /[(\[{]$/.test(out);
      const beforePunctOrClose = /^[)\]}.,;:!?]/.test(chunk.trimStart());
      const ligatureJoin = prevEndedWithLigature && /^[a-z]/.test(chunk);
      const prevWasMathOp = /[=+\-−*/∑∫∏√±≤≥<>]$/.test(prevRawTrimmed);
      const nextIsMathOp = /^[=+\-−*/∑∫∏√±≤≥<>]/.test(chunk.trimStart());

      if (
        !alreadySpaced &&
        !afterOpenBracket &&
        !beforePunctOrClose &&
        !ligatureJoin &&
        gap > charWidthEst * (prevWasMathOp || nextIsMathOp ? 0.28 : 0.48)
      ) {
        out += ' ';
      }
    }

    out += chunk;
    // Use generous width estimation for ligature glyphs whose PDF box is often narrower than rendered ink
    const isLig = isUnicodeLigature(rawChunk);
    const widthEst = isLig
      ? Math.max(part.width || 0, chunk.length * (part.height || 10) * 0.46)
      : part.width && part.width > 0
        ? part.width
        : chunk.length * (part.height || 10) * 0.48;

    prevEndX = part.x + widthEst;
    prevEndedWithLigature = /[\ufb00-\ufb04]$/.test(rawChunk);
    prevRawTrimmed = chunk.trimEnd();
  }

  return normalizeWhitespace(out);
}

function isTinyFormulaFragment(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/^\(\d+(?:\.\d+)?\)$/.test(t)) return true; // equation numbers like (1.3)
  if (/^[.,;:]$/.test(t)) return true;
  return t.length <= 2 && /^[a-zA-Z0-9∑∫∏√±=+\-−/*_^{}()[\]]+$/.test(t);
}

function containsFormulaSignal(text: string): boolean {
  return /[=∑∫∏√±≤≥≠≈×÷]/.test(text);
}

async function runGeminiPdfOcr(buffer: Buffer): Promise<string> {
  const base64 = buffer.toString('base64');
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      {
        type: 'document',
        mime_type: 'application/pdf',
        data: base64,
      },
      {
        type: 'text',
        text:
          'Extract all readable text from this scanned PDF in exact reading order. ' +
          'Rejoin hyphenated words broken across lines, keep every word complete, preserve paragraph breaks with blank lines, ' +
          'keep mathematical formulas cleanly on one line with their equation number, ' +
          'and keep chapter titles or section headings on their own standalone lines. ' +
          'Do not summarize or add commentary—output only the extracted text.',
      },
    ],
    generation_config: { thinking_level: 'low' },
    store: false,
  });
  return (interaction.output_text ?? '').trim();
}

export async function parsePdfFile(
  buffer: Buffer,
  fallbackTitle: string,
  forceOcr: boolean = false,
  onProgress?: (stage: string) => Promise<void> | void,
): Promise<ParsedDocument> {
  let title = fallbackTitle;
  let author = 'Unknown Author';
  let usedOcr = false;
  let extractedText = '';
  let blocks: RawBlock[] = [];

  if (!forceOcr) {
    const uint8 = new Uint8Array(buffer);
    const loadingTask = pdfjsLib.getDocument({
      data: uint8,
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const pdf = await loadingTask.promise;

    try {
      const meta = await pdf.getMetadata();
      const info = (meta?.info ?? {}) as Record<string, unknown>;
      if (typeof info.Title === 'string' && info.Title.trim().length > 1) {
        title = info.Title.trim();
      }
      if (typeof info.Author === 'string' && info.Author.trim().length > 1) {
        author = info.Author.trim();
      }
    } catch {
      // ignore metadata read errors
    }

    const numPages = pdf.numPages;
    const allPages: string[] = [];
    let totalChars = 0;

    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const items = textContent.items as PdfTextItem[];

      const lineBuckets: Array<{
        y: number;
        avgHeight: number;
        parts: Array<{ x: number; width: number; height: number; text: string }>;
      }> = [];

      for (const item of items) {
        const str = item.str ?? '';
        if (!str) continue;
        const x = item.transform?.[4] ?? 0;
        const y = item.transform?.[5] ?? 0;
        const h = Math.abs(item.height || item.transform?.[3] || 11);
        const w = Math.abs(item.width || 0);

        let bucket = lineBuckets.find((b) => Math.abs(b.y - y) < Math.max(3.5, Math.max(b.avgHeight, h) * 0.48));
        if (!bucket) {
          bucket = { y, avgHeight: h, parts: [] };
          lineBuckets.push(bucket);
        } else {
          // Keep the main body height rather than letting tiny subscripts shrink the bucket height
          bucket.avgHeight = Math.max(bucket.avgHeight, h);
        }
        bucket.parts.push({ x, width: w, height: h, text: str });
      }

      lineBuckets.sort((a, b) => b.y - a.y);

      const pageLines: string[] = [];
      let prevY: number | null = null;
      let prevHeight = 11;

      for (const bucket of lineBuckets) {
        const lineText = joinLinePartsByGap(bucket.parts);
        if (!lineText) continue;

        const prevLine = pageLines.length > 0 ? pageLines[pageLines.length - 1] : '';
        const isFormulaFrag =
          isTinyFormulaFragment(lineText) ||
          (containsFormulaSignal(prevLine) && lineText.length <= 10);

        // Only insert a paragraph break on a genuine large vertical gap AND after a sentence terminator.
        const verticalGap = prevY !== null ? prevY - bucket.y : 0;
        const prevEndsSentence = /[.!?]["'”’)\]]*$/.test(prevLine);

        if (
          prevY !== null &&
          !isFormulaFrag &&
          verticalGap > prevHeight * 1.75 &&
          (prevEndsSentence || verticalGap > prevHeight * 2.8)
        ) {
          pageLines.push('');
        }

        pageLines.push(lineText);
        totalChars += lineText.length;
        prevY = bucket.y;
        prevHeight = bucket.avgHeight || 11;
      }

      if (pageLines.length > 0) {
        allPages.push(pageLines.join('\n'));
      }
    }

    // Join pages with single newline so sentences split across page breaks continue cleanly
    extractedText = allPages.join('\n').trim();
    const avgCharsPerPage = numPages > 0 ? totalChars / numPages : totalChars;

    if (avgCharsPerPage < 45 && buffer.length <= 20 * 1024 * 1024 && process.env.GEMINI_API_KEY) {
      try {
        if (onProgress) await onProgress('Running OCR on scanned PDF…');
        const ocrText = await runGeminiPdfOcr(buffer);
        if (ocrText.length > extractedText.length) {
          extractedText = ocrText;
          usedOcr = true;
        }
      } catch (ocrErr) {
        console.warn('OCR fallback failed:', ocrErr);
        if (extractedText.length < 20) {
          throw new Error(
            'This PDF appears to be scanned and OCR could not process it. Please try again shortly.',
          );
        }
      }
    }
  } else {
    if (onProgress) await onProgress('Running OCR on scanned PDF…');
    extractedText = await runGeminiPdfOcr(buffer);
    usedOcr = true;
  }

  // Local glyph-gap joining, de-hyphenation, and ligature repair run instantly during extraction.
  // Users can run optional AI formatting on demand from the reader ("Format AI") or chapter organizer.

  blocks = segmentPlainTextIntoBlocks(extractedText);
  if (blocks.length === 0) {
    throw new Error('No readable text could be extracted from this PDF.');
  }

  const chapters = organizeBlocksIntoChapters(blocks, title);
  return {
    title,
    author,
    usedOcr,
    chapters,
  };
}
