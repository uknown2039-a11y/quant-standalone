import fs from 'fs';
import { asc, eq } from 'drizzle-orm';
import { db, withDbRetry } from '../../db/index.ts';
import { books, chapters, paragraphs } from '../../db/schema.ts';
import { COVERS_DIR, ensureStorageDirs, resolveSafePath, UPLOADS_DIR } from '../storage.ts';
import { formatChapterBlocksWithAi } from './aiFormatter.ts';
import { parseDocxFile } from './docxParser.ts';
import { parseEpubFile } from './epubParser.ts';
import { parsePdfFile } from './pdfParser.ts';
import {
  countWords,
  estimateDurationSec,
  organizeBlocksIntoChapters,
  sanitizeForPostgres,
  segmentPlainTextIntoBlocks,
  type ParsedChapter,
  type ParsedDocument,
} from './textSegmenter.ts';

const activeJobs = new Set<number>();

function cleanBaseTitle(filename: string): string {
  return (
    filename
      .replace(/\.(pdf|epub|txt|docx)$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Untitled Document'
  );
}

async function persistChaptersAndParagraphs(bookId: number, parsedChapters: ParsedChapter[]) {
  await withDbRetry(() => db.delete(paragraphs).where(eq(paragraphs.bookId, bookId)));
  await withDbRetry(() => db.delete(chapters).where(eq(chapters.bookId, bookId)));

  let globalIndex = 0;
  let totalWords = 0;
  let totalParagraphs = 0;

  for (let cIdx = 0; cIdx < parsedChapters.length; cIdx++) {
    const ch = parsedChapters[cIdx];
    const cleanBlocks = ch.blocks
      .map((b) => ({ kind: b.kind, text: sanitizeForPostgres(b.text).trim() }))
      .filter((b) => b.text.length > 0);
    const chTitle = sanitizeForPostgres(ch.title || `Chapter ${cIdx + 1}`).trim() || `Chapter ${cIdx + 1}`;
    const chWords = cleanBlocks.reduce((sum, b) => sum + countWords(b.text), 0);
    const chDuration = estimateDurationSec(chWords);

    const [insertedChapter] = await withDbRetry(() =>
      db
        .insert(chapters)
        .values({
          bookId,
          chapterIndex: cIdx,
          title: chTitle.slice(0, 250),
          wordCount: chWords,
          paragraphCount: cleanBlocks.length,
          estimatedDurationSec: chDuration,
        })
        .returning(),
    );

    if (cleanBlocks.length > 0) {
      const paraValues = cleanBlocks.map((block, pIdx) => {
        const words = countWords(block.text);
        const row = {
          bookId,
          chapterId: insertedChapter.id,
          chapterIndex: cIdx,
          paragraphIndex: pIdx,
          globalIndex,
          kind: block.kind,
          text: block.text,
          wordCount: words,
        };
        globalIndex++;
        return row;
      });

      for (let i = 0; i < paraValues.length; i += 100) {
        const batch = paraValues.slice(i, i + 100);
        await withDbRetry(() => db.insert(paragraphs).values(batch));
      }
    }

    totalWords += chWords;
    totalParagraphs += cleanBlocks.length;
  }

  return {
    totalChapters: parsedChapters.length,
    totalParagraphs,
    totalWords,
    estimatedDurationSec: estimateDurationSec(totalWords),
  };
}

export async function processBookInBackground(
  bookId: number,
  options: { forceOcr?: boolean } = {},
): Promise<void> {
  if (activeJobs.has(bookId)) return;
  activeJobs.add(bookId);

  try {
    ensureStorageDirs();
    const rows = await db.select().from(books).where(eq(books.id, bookId)).limit(1);
    const book = rows[0];
    if (!book) return;

    const updateStage = async (stage: string) => {
      await db
        .update(books)
        .set({ processingStage: stage, updatedAt: new Date() })
        .where(eq(books.id, bookId));
    };

    await db
      .update(books)
      .set({
        processingStatus: 'processing',
        processingStage: options.forceOcr ? 'Running OCR on document…' : 'Extracting text…',
        processingError: null,
        updatedAt: new Date(),
      })
      .where(eq(books.id, bookId));

    const filePath = resolveSafePath(UPLOADS_DIR, book.storagePath);
    const buffer = fs.readFileSync(filePath);
    const fallbackTitle = book.title || cleanBaseTitle(book.originalFilename);

    let parsed: ParsedDocument;
    if (book.format === 'epub') {
      parsed = await parseEpubFile(buffer, fallbackTitle);
    } else if (book.format === 'docx') {
      parsed = await parseDocxFile(buffer, fallbackTitle);
    } else if (book.format === 'pdf') {
      parsed = await parsePdfFile(buffer, fallbackTitle, options.forceOcr, updateStage);
    } else {
      const rawText = buffer.toString('utf8');
      const blocks = segmentPlainTextIntoBlocks(rawText);
      if (blocks.length === 0) {
        throw new Error('The uploaded TXT file contains no readable text.');
      }
      parsed = {
        title: fallbackTitle,
        author: book.author || 'Unknown Author',
        usedOcr: false,
        chapters: organizeBlocksIntoChapters(blocks, fallbackTitle),
      };
    }

    await updateStage('Organizing chapters and reading order…');

    let coverType = book.coverType;
    let coverValue = book.coverValue;
    if (parsed.cover) {
      const coverRel = `book_${bookId}.${parsed.cover.ext}`;
      const coverFull = resolveSafePath(COVERS_DIR, coverRel);
      fs.writeFileSync(coverFull, parsed.cover.buffer);
      coverType = 'embedded';
      coverValue = coverRel;
    }

    const stats = await persistChaptersAndParagraphs(bookId, parsed.chapters);

    await db
      .update(books)
      .set({
        title:
          book.title && book.title !== cleanBaseTitle(book.originalFilename)
            ? book.title
            : parsed.title || fallbackTitle,
        author:
          book.author && book.author !== 'Unknown Author'
            ? book.author
            : parsed.author || 'Unknown Author',
        coverType,
        coverValue,
        processingStatus: 'ready',
        processingStage: parsed.usedOcr ? 'Ready (OCR & AI formatted)' : 'Ready to listen',
        processingError: null,
        usedOcr: parsed.usedOcr,
        ...stats,
        lastChapterIndex: 0,
        lastParagraphIndex: 0,
        lastAudioTimeSec: 0,
        progressPercent: 0,
        updatedAt: new Date(),
      })
      .where(eq(books.id, bookId));
  } catch (err) {
    const causeMsg =
      err && typeof err === 'object' && 'cause' in err && (err as { cause?: unknown }).cause instanceof Error
        ? (err as { cause: Error }).cause.message
        : '';
    console.error(`Book processing failed for bookId=${bookId}: ${err instanceof Error ? err.message : String(err)}${causeMsg ? ` | cause: ${causeMsg}` : ''}`);
    const message = causeMsg || (err instanceof Error ? err.message : 'Unable to extract text from this document.');
    await withDbRetry(() =>
      db
        .update(books)
        .set({
          processingStatus: 'failed',
          processingStage: 'Processing failed',
          processingError: message.slice(0, 400),
          updatedAt: new Date(),
        })
        .where(eq(books.id, bookId)),
    ).catch(() => {});
  } finally {
    activeJobs.delete(bookId);
  }
}

export async function formatExistingBookWithAi(bookId: number): Promise<void> {
  if (activeJobs.has(bookId)) return;
  activeJobs.add(bookId);

  try {
    const updateStage = async (stage: string) => {
      await db
        .update(books)
        .set({ processingStage: stage, updatedAt: new Date() })
        .where(eq(books.id, bookId));
    };

    await db
      .update(books)
      .set({
        processingStatus: 'processing',
        processingStage: 'Preparing AI formatting…',
        processingError: null,
        updatedAt: new Date(),
      })
      .where(eq(books.id, bookId));

    const chRows = await db
      .select()
      .from(chapters)
      .where(eq(chapters.bookId, bookId))
      .orderBy(asc(chapters.chapterIndex));

    const pRows = await db
      .select()
      .from(paragraphs)
      .where(eq(paragraphs.bookId, bookId))
      .orderBy(asc(paragraphs.globalIndex));

    const parsedChapters: ParsedChapter[] = chRows.map((ch) => ({
      title: ch.title,
      blocks: pRows
        .filter((p) => p.chapterId === ch.id)
        .map((p) => ({
          kind: (p.kind as 'heading' | 'subheading' | 'paragraph') || 'paragraph',
          text: p.text,
        })),
    }));

    const cleaned = await formatChapterBlocksWithAi(parsedChapters, updateStage);
    const stats = await persistChaptersAndParagraphs(bookId, cleaned);

    await db
      .update(books)
      .set({
        processingStatus: 'ready',
        processingStage: 'Ready (AI formatted)',
        processingError: null,
        ...stats,
        updatedAt: new Date(),
      })
      .where(eq(books.id, bookId));
  } catch (err) {
    console.error(`AI formatting failed for bookId=${bookId}:`, err);
    await db
      .update(books)
      .set({
        processingStatus: 'ready',
        processingStage: 'Ready to listen',
        processingError: null,
        updatedAt: new Date(),
      })
      .where(eq(books.id, bookId));
  } finally {
    activeJobs.delete(bookId);
  }
}

export function enqueueBookProcessing(bookId: number, options: { forceOcr?: boolean } = {}): void {
  setImmediate(() => {
    void processBookInBackground(bookId, options);
  });
}

export function enqueueBookAiFormatting(bookId: number): void {
  setImmediate(() => {
    void formatExistingBookWithAi(bookId);
  });
}
