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

/**
 * Joins PDF text fragments using real horizontal glyph gaps so split kerning runs
 * (like ["in", "tell", "igent"]) stay whole words instead of "in tell igent".
 */
function joinLinePartsByGap(parts: Array<{ x: number; width: number; height: number; text: string }>): string {
  if (parts.length === 0) return '';
  parts.sort((a, b) => a.x - b.x);

  let out = '';
  let prevEndX: number | null = null;

  for (const part of parts) {
    const chunk = part.text;
    if (!chunk) continue;

    if (prevEndX !== null && out.length > 0) {
      const gap = part.x - prevEndX;
      const charWidthEst = part.height > 0 ? part.height * 0.42 : 4.6;
      const alreadySpaced = /\s$/.test(out) || /^\s/.test(chunk);
      if (!alreadySpaced && gap > charWidthEst * 0.32) {
        out += ' ';
      }
    }

    out += chunk;
    const widthEst = part.width && part.width > 0 ? part.width : chunk.length * (part.height || 10) * 0.48;
    prevEndX = part.x + widthEst;
  }

  return normalizeWhitespace(out);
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
    const allLines: string[] = [];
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

        let bucket = lineBuckets.find((b) => Math.abs(b.y - y) < Math.max(3, h * 0.45));
        if (!bucket) {
          bucket = { y, avgHeight: h, parts: [] };
          lineBuckets.push(bucket);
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

        if (prevY !== null && prevY - bucket.y > prevHeight * 1.65) {
          pageLines.push('');
        }
        pageLines.push(lineText);
        totalChars += lineText.length;
        prevY = bucket.y;
        prevHeight = bucket.avgHeight || 11;
      }

      if (pageLines.length > 0) {
        allLines.push(pageLines.join('\n'));
      }
    }

    extractedText = allLines.join('\n\n').trim();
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
