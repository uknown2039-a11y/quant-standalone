import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { db, withDbRetry } from './src/db/index.ts';
import {
  bookmarks,
  books,
  chapters,
  listeningHistory,
  paragraphs,
} from './src/db/schema.ts';
import { getOrCreateUser, updateUserPreferences } from './src/db/users.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  COVERS_DIR,
  ensureStorageDirs,
  generateSafeFilename,
  resolveSafePath,
  safeDeleteFile,
  sanitizeUidFolder,
  UPLOADS_DIR,
} from './src/server/storage.ts';
import { signScopedToken, verifyScopedToken } from './src/server/tokens.ts';
import {
  enqueueBookAiFormatting,
  enqueueBookProcessing,
} from './src/server/parsers/index.ts';
import { countWords, estimateDurationSec } from './src/server/parsers/textSegmenter.ts';
import { getActiveTtsProviderId, getOrSynthesizeSpeech } from './src/server/tts/index.ts';
import {
  PLAYBACK_SPEED_PRESETS,
  PRESET_COVERS,
  TTS_VOICES,
  type BookDTO,
  type BookFormat,
} from './src/shared/types.ts';

ensureStorageDirs();

const app = express();
app.use(express.json({ limit: '2mb' }));

// Allowed file formats for upload
const ALLOWED_EXTENSIONS: Record<string, BookFormat> = {
  '.pdf': 'pdf',
  '.epub': 'epub',
  '.txt': 'txt',
  '.docx': 'docx',
};

const uploadStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      const authReq = req as AuthRequest;
      const folder = sanitizeUidFolder(authReq.user?.uid || 'anon');
      const userDir = resolveSafePath(UPLOADS_DIR, folder);
      if (!fs.existsSync(userDir)) {
        fs.mkdirSync(userDir, { recursive: true });
      }
      cb(null, userDir);
    } catch (err) {
      cb(err as Error, UPLOADS_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, generateSafeFilename(ext.replace('.', '')));
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB per file
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS[ext]) {
      cb(new Error('Unsupported file format. Please upload PDF, EPUB, TXT, or DOCX files.'));
      return;
    }
    cb(null, true);
  },
});

function toBookDTO(row: typeof books.$inferSelect, userId: number): BookDTO {
  const coverUrl =
    row.coverType === 'embedded'
      ? `/api/books/${row.id}/cover?t=${encodeURIComponent(signScopedToken('cover', row.id, userId))}`
      : row.coverValue;

  return {
    id: row.id,
    title: row.title,
    author: row.author,
    format: row.format as BookFormat,
    originalFilename: row.originalFilename,
    fileSizeBytes: row.fileSizeBytes,
    coverUrl,
    coverType: row.coverType === 'embedded' ? 'embedded' : 'preset',
    processingStatus: row.processingStatus as BookDTO['processingStatus'],
    processingStage: row.processingStage,
    processingError: row.processingError,
    usedOcr: row.usedOcr,
    totalChapters: row.totalChapters,
    totalParagraphs: row.totalParagraphs,
    totalWords: row.totalWords,
    estimatedDurationSec: row.estimatedDurationSec,
    lastChapterIndex: row.lastChapterIndex,
    lastParagraphIndex: row.lastParagraphIndex,
    lastAudioTimeSec: row.lastAudioTimeSec,
    progressPercent: row.progressPercent,
    lastOpenedAt: row.lastOpenedAt ? row.lastOpenedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function parsePositiveInt(raw: string | undefined): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function parseNonNegativeInt(raw: string | undefined): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return null;
  return n;
}

async function resolveDbUser(req: AuthRequest) {
  const uid = req.user!.uid;
  const email = req.user!.email ?? '';
  const name = typeof req.user!.name === 'string' ? req.user!.name : null;
  return getOrCreateUser(uid, email, name);
}

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// Authenticated standalone deployment ZIP download (kept outside public/)
app.get('/api/export/zip', requireAuth, (_req: AuthRequest, res: Response) => {
  const zipPath = path.resolve(process.cwd(), 'quant-standalone.zip');
  if (!fs.existsSync(zipPath)) {
    res.status(404).json({ error: 'Standalone ZIP archive not found.' });
    return;
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="quant-standalone.zip"');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(zipPath);
});

// Voices & speeds metadata
app.get('/api/tts/voices', (_req: Request, res: Response) => {
  res.json({
    voices: TTS_VOICES,
    speedPresets: PLAYBACK_SPEED_PRESETS,
    provider: getActiveTtsProviderId(),
  });
});

// Auth profile & preferences
app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveDbUser(req);
    res.json({
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        preferredVoice: user.preferredVoice,
        preferredSpeed: user.preferredSpeed,
        readingTheme: user.readingTheme,
        readingFontSize: user.readingFontSize,
        readingWidth: user.readingWidth,
        autoScroll: user.autoScroll,
        continuousPlayback: user.continuousPlayback,
      },
    });
  } catch (error) {
    console.error('GET /api/auth/me error:', error);
    res.status(500).json({ error: 'Unable to load account profile.' });
  }
});

const preferencesSchema = z.object({
  preferredVoice: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-zA-Z0-9_:-]+$/)
    .optional(),
  preferredSpeed: z.number().min(0.5).max(3.0).optional(),
  readingTheme: z.enum(['dark', 'light']).optional(),
  readingFontSize: z.number().int().min(13).max(30).optional(),
  readingWidth: z.enum(['narrow', 'normal', 'wide']).optional(),
  autoScroll: z.boolean().optional(),
  continuousPlayback: z.boolean().optional(),
});

app.patch('/api/preferences', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = preferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid preferences payload.' });
      return;
    }
    const user = await resolveDbUser(req);
    const updated = await updateUserPreferences(user.id, parsed.data);
    res.json({
      user: {
        id: updated.id,
        uid: updated.uid,
        email: updated.email,
        displayName: updated.displayName,
        preferredVoice: updated.preferredVoice,
        preferredSpeed: updated.preferredSpeed,
        readingTheme: updated.readingTheme,
        readingFontSize: updated.readingFontSize,
        readingWidth: updated.readingWidth,
        autoScroll: updated.autoScroll,
        continuousPlayback: updated.continuousPlayback,
      },
    });
  } catch (error) {
    console.error('PATCH /api/preferences error:', error);
    res.status(500).json({ error: 'Unable to save preferences.' });
  }
});

// Dashboard summary
app.get('/api/dashboard', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveDbUser(req);
    const allBooks = await db
      .select()
      .from(books)
      .where(eq(books.userId, user.id))
      .orderBy(desc(books.updatedAt));

    const recentHistory = await db
      .select({
        id: listeningHistory.id,
        bookId: listeningHistory.bookId,
        chapterIndex: listeningHistory.chapterIndex,
        chapterTitle: listeningHistory.chapterTitle,
        paragraphIndex: listeningHistory.paragraphIndex,
        durationSec: listeningHistory.durationSec,
        listenedAt: listeningHistory.listenedAt,
        bookTitle: books.title,
        bookAuthor: books.author,
        bookCoverType: books.coverType,
        bookCoverValue: books.coverValue,
      })
      .from(listeningHistory)
      .innerJoin(books, eq(listeningHistory.bookId, books.id))
      .where(eq(listeningHistory.userId, user.id))
      .orderBy(desc(listeningHistory.listenedAt))
      .limit(10);

    const [bookmarkCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(bookmarks)
      .where(eq(bookmarks.userId, user.id));

    const [totalListenRow] = await db
      .select({ total: sql<number>`coalesce(sum(${listeningHistory.durationSec}), 0)::int` })
      .from(listeningHistory)
      .where(eq(listeningHistory.userId, user.id));

    const dtos = allBooks.map((b) => toBookDTO(b, user.id));
    const readyBooks = dtos.filter((b) => b.processingStatus === 'ready');
    const completedBooks = readyBooks.filter((b) => b.progressPercent >= 98);
    const averageProgress =
      readyBooks.length > 0
        ? Math.round(readyBooks.reduce((s, b) => s + b.progressPercent, 0) / readyBooks.length)
        : 0;

    const recentlyOpened = [...dtos]
      .filter((b) => b.lastOpenedAt !== null)
      .sort((a, b) => new Date(b.lastOpenedAt!).getTime() - new Date(a.lastOpenedAt!).getTime())
      .slice(0, 6);

    const continueListening =
      recentlyOpened.find((b) => b.processingStatus === 'ready' && b.progressPercent < 99) ??
      readyBooks[0] ??
      null;

    const recentlyUploaded = [...dtos]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 8);

    const historyDTOs = recentHistory.map((h) => ({
      id: h.id,
      bookId: h.bookId,
      bookTitle: h.bookTitle,
      bookAuthor: h.bookAuthor,
      bookCoverUrl:
        h.bookCoverType === 'embedded'
          ? `/api/books/${h.bookId}/cover?t=${encodeURIComponent(signScopedToken('cover', h.bookId, user.id))}`
          : h.bookCoverValue,
      chapterIndex: h.chapterIndex,
      chapterTitle: h.chapterTitle,
      paragraphIndex: h.paragraphIndex,
      durationSec: h.durationSec,
      listenedAt: h.listenedAt.toISOString(),
    }));

    res.json({
      stats: {
        totalBooks: dtos.length,
        readyBooks: readyBooks.length,
        completedBooks: completedBooks.length,
        totalListeningSec: totalListenRow?.total ?? 0,
        totalBookmarks: bookmarkCountRow?.count ?? 0,
        averageProgress,
      },
      continueListening,
      recentlyOpened,
      recentlyUploaded,
      recentHistory: historyDTOs,
    });
  } catch (error) {
    console.error('GET /api/dashboard error:', error);
    res.status(500).json({ error: 'Unable to load dashboard.' });
  }
});

// Books list with search & format filter
app.get('/api/books', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveDbUser(req);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const format = typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : '';

    const conditions = [eq(books.userId, user.id)];
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(or(ilike(books.title, pattern), ilike(books.author, pattern), ilike(books.originalFilename, pattern))!);
    }
    if (format && ['pdf', 'epub', 'txt', 'docx'].includes(format)) {
      conditions.push(eq(books.format, format));
    }

    const rows = await withDbRetry(() =>
      db
        .select()
        .from(books)
        .where(and(...conditions))
        .orderBy(desc(books.createdAt)),
    );

    res.json({ books: rows.map((r) => toBookDTO(r, user.id)) });
  } catch (error) {
    console.error('GET /api/books error:', error);
    res.status(500).json({ error: 'Unable to load library.' });
  }
});

// Multi-file upload
app.post('/api/books/upload', requireAuth, (req: AuthRequest, res: Response) => {
  upload.array('files', 10)(req, res, async (uploadErr) => {
    if (uploadErr) {
      const msg =
        uploadErr instanceof Error ? uploadErr.message : 'File upload failed.';
      res.status(400).json({ error: msg });
      return;
    }

    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Please select at least one PDF, EPUB, TXT, or DOCX file.' });
      return;
    }

    try {
      const user = await resolveDbUser(req);
      const userFolder = sanitizeUidFolder(user.uid);
      const created: BookDTO[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = path.extname(file.originalname).toLowerCase();
        const format = ALLOWED_EXTENSIONS[ext] ?? 'txt';
        const baseTitle =
          file.originalname
            .replace(/\.(pdf|epub|txt|docx)$/i, '')
            .replace(/[_-]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim() || 'Untitled Document';

        const coverPreset = PRESET_COVERS[(Date.now() + i) % PRESET_COVERS.length];
        const storagePath = path.posix.join(userFolder, path.basename(file.path));

        const [inserted] = await db
          .insert(books)
          .values({
            userId: user.id,
            title: baseTitle,
            author: 'Unknown Author',
            format,
            originalFilename: file.originalname.slice(0, 255),
            fileSizeBytes: file.size,
            storagePath,
            coverType: 'preset',
            coverValue: coverPreset,
            processingStatus: 'pending',
            processingStage: 'Queued for extraction',
          })
          .returning();

        enqueueBookProcessing(inserted.id);
        created.push(toBookDTO(inserted, user.id));
      }

      res.status(201).json({ books: created });
    } catch (error) {
      console.error('POST /api/books/upload error:', error);
      // Clean up uploaded files on DB error
      for (const file of files) {
        try {
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
      }
      res.status(500).json({ error: 'Failed to store uploaded books.' });
    }
  });
});

// Single book details + chapters + bookmarks
app.get('/api/books/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookId = parsePositiveInt(req.params.id);
    if (!bookId) {
      res.status(400).json({ error: 'Invalid book ID.' });
      return;
    }
    const user = await resolveDbUser(req);
    const [book] = await db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
      .limit(1);

    if (!book) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }

    const chapterRows = await db
      .select()
      .from(chapters)
      .where(eq(chapters.bookId, bookId))
      .orderBy(asc(chapters.chapterIndex));

    const bookmarkRows = await db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.bookId, bookId), eq(bookmarks.userId, user.id)))
      .orderBy(asc(bookmarks.chapterIndex), asc(bookmarks.paragraphIndex));

    res.json({
      book: toBookDTO(book, user.id),
      chapters: chapterRows.map((c) => ({
        id: c.id,
        bookId: c.bookId,
        chapterIndex: c.chapterIndex,
        title: c.title,
        wordCount: c.wordCount,
        paragraphCount: c.paragraphCount,
        estimatedDurationSec: c.estimatedDurationSec,
      })),
      bookmarks: bookmarkRows.map((bm) => ({
        id: bm.id,
        bookId: bm.bookId,
        chapterIndex: bm.chapterIndex,
        paragraphIndex: bm.paragraphIndex,
        chapterTitle: bm.chapterTitle,
        excerpt: bm.excerpt,
        note: bm.note,
        createdAt: bm.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('GET /api/books/:id error:', error);
    res.status(500).json({ error: 'Unable to load book details.' });
  }
});

// Rename / update book metadata
const updateBookSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  author: z.string().trim().min(1).max(160).optional(),
  coverPreset: z.string().optional(),
});

app.patch('/api/books/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookId = parsePositiveInt(req.params.id);
    if (!bookId) {
      res.status(400).json({ error: 'Invalid book ID.' });
      return;
    }
    const parsed = updateBookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid metadata update.' });
      return;
    }
    const user = await resolveDbUser(req);
    const updates: Partial<typeof books.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.title !== undefined) updates.title = parsed.data.title;
    if (parsed.data.author !== undefined) updates.author = parsed.data.author;
    if (
      parsed.data.coverPreset &&
      (PRESET_COVERS as readonly string[]).includes(parsed.data.coverPreset)
    ) {
      updates.coverType = 'preset';
      updates.coverValue = parsed.data.coverPreset;
    }

    const [updated] = await db
      .update(books)
      .set(updates)
      .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }
    res.json({ book: toBookDTO(updated, user.id) });
  } catch (error) {
    console.error('PATCH /api/books/:id error:', error);
    res.status(500).json({ error: 'Unable to update book.' });
  }
});

// Delete book & stored file
app.delete('/api/books/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookId = parsePositiveInt(req.params.id);
    if (!bookId) {
      res.status(400).json({ error: 'Invalid book ID.' });
      return;
    }
    const user = await resolveDbUser(req);
    const [existing] = await db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }

    await db.delete(books).where(and(eq(books.id, bookId), eq(books.userId, user.id)));
    safeDeleteFile(UPLOADS_DIR, existing.storagePath);
    if (existing.coverType === 'embedded') {
      safeDeleteFile(COVERS_DIR, existing.coverValue);
    }

    res.json({ deleted: true, id: bookId });
  } catch (error) {
    console.error('DELETE /api/books/:id error:', error);
    res.status(500).json({ error: 'Unable to delete book.' });
  }
});

// Reprocess book (with optional forced OCR for scanned PDFs)
app.post('/api/books/:id/reprocess', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookId = parsePositiveInt(req.params.id);
    if (!bookId) {
      res.status(400).json({ error: 'Invalid book ID.' });
      return;
    }
    const user = await resolveDbUser(req);
    const [existing] = await db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }

    const forceOcr = Boolean(req.body?.forceOcr) && existing.format === 'pdf';
    await db
      .update(books)
      .set({
        processingStatus: 'pending',
        processingStage: forceOcr ? 'Queued for OCR extraction' : 'Queued for re-extraction',
        processingError: null,
        updatedAt: new Date(),
      })
      .where(eq(books.id, bookId));

    enqueueBookProcessing(bookId, { forceOcr });
    res.json({ queued: true });
  } catch (error) {
    console.error('POST /api/books/:id/reprocess error:', error);
    res.status(500).json({ error: 'Unable to reprocess book.' });
  }
});

// Format an already-uploaded book with AI to repair broken/half-cut words and spacing
app.post('/api/books/:id/format-ai', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookId = parsePositiveInt(req.params.id);
    if (!bookId) {
      res.status(400).json({ error: 'Invalid book ID.' });
      return;
    }
    const user = await resolveDbUser(req);
    const [existing] = await db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }

    await db
      .update(books)
      .set({
        processingStatus: 'processing',
        processingStage: 'Queued for AI formatting…',
        processingError: null,
        updatedAt: new Date(),
      })
      .where(eq(books.id, bookId));

    enqueueBookAiFormatting(bookId);
    res.json({ queued: true });
  } catch (error) {
    console.error('POST /api/books/:id/format-ai error:', error);
    res.status(500).json({ error: 'Unable to start AI formatting.' });
  }
});

// Chapter paragraphs with HMAC audio tokens
app.get(
  '/api/books/:id/chapters/:chapterIndex',
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const bookId = parsePositiveInt(req.params.id);
      const chapterIndex = parseNonNegativeInt(req.params.chapterIndex);
      if (!bookId || chapterIndex === null) {
        res.status(400).json({ error: 'Invalid book or chapter index.' });
        return;
      }
      const user = await resolveDbUser(req);
      const [book] = await db
        .select()
        .from(books)
        .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
        .limit(1);

      if (!book) {
        res.status(404).json({ error: 'Book not found.' });
        return;
      }

      const [chapter] = await db
        .select()
        .from(chapters)
        .where(and(eq(chapters.bookId, bookId), eq(chapters.chapterIndex, chapterIndex)))
        .limit(1);

      if (!chapter) {
        res.status(404).json({ error: 'Chapter not found.' });
        return;
      }

      const paraRows = await db
        .select()
        .from(paragraphs)
        .where(and(eq(paragraphs.bookId, bookId), eq(paragraphs.chapterId, chapter.id)))
        .orderBy(asc(paragraphs.paragraphIndex));

      // Update lastOpenedAt
      await db
        .update(books)
        .set({ lastOpenedAt: new Date() })
        .where(eq(books.id, bookId));

      res.json({
        chapter: {
          id: chapter.id,
          bookId: chapter.bookId,
          chapterIndex: chapter.chapterIndex,
          title: chapter.title,
          wordCount: chapter.wordCount,
          paragraphCount: chapter.paragraphCount,
          estimatedDurationSec: chapter.estimatedDurationSec,
        },
        paragraphs: paraRows.map((p) => ({
          id: p.id,
          bookId: p.bookId,
          chapterId: p.chapterId,
          chapterIndex: p.chapterIndex,
          paragraphIndex: p.paragraphIndex,
          globalIndex: p.globalIndex,
          kind: p.kind,
          text: p.text,
          wordCount: p.wordCount,
          audioToken: signScopedToken('audio', p.id, user.id),
        })),
      });
    } catch (error) {
      console.error('GET /api/books/:id/chapters/:chapterIndex error:', error);
      res.status(500).json({ error: 'Unable to load chapter text.' });
    }
  },
);

// Manual chapter reorganization (rename / split / merge)
const reorganizeSchema = z.object({
  chapters: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        startGlobalIndex: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(500),
});

app.put(
  '/api/books/:id/chapters/reorganize',
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const bookId = parsePositiveInt(req.params.id);
      if (!bookId) {
        res.status(400).json({ error: 'Invalid book ID.' });
        return;
      }
      const parsed = reorganizeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid chapter organization payload.' });
        return;
      }
      const user = await resolveDbUser(req);
      const [book] = await db
        .select()
        .from(books)
        .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
        .limit(1);

      if (!book) {
        res.status(404).json({ error: 'Book not found.' });
        return;
      }

      const allParas = await db
        .select()
        .from(paragraphs)
        .where(eq(paragraphs.bookId, bookId))
        .orderBy(asc(paragraphs.globalIndex));

      if (allParas.length === 0) {
        res.status(400).json({ error: 'Book has no extracted paragraphs to organize.' });
        return;
      }

      // Normalize and sort chapter start points
      const specs = [...parsed.data.chapters]
        .sort((a, b) => a.startGlobalIndex - b.startGlobalIndex)
        .filter((item, idx, arr) => idx === 0 || item.startGlobalIndex > arr[idx - 1].startGlobalIndex);

      specs[0].startGlobalIndex = 0;

      // Delete old chapters & recreate preserving all paragraphs via updated references
      // Copy paragraph payloads into memory before replacing chapter records
      const snapshot = allParas.map((p) => ({
        kind: p.kind,
        text: p.text,
        wordCount: p.wordCount || countWords(p.text),
      }));

      await db.delete(paragraphs).where(eq(paragraphs.bookId, bookId));
      await db.delete(chapters).where(eq(chapters.bookId, bookId));

      let totalWords = 0;
      const newChapterRows: Array<{
        id: number;
        bookId: number;
        chapterIndex: number;
        title: string;
        wordCount: number;
        paragraphCount: number;
        estimatedDurationSec: number;
      }> = [];

      for (let cIdx = 0; cIdx < specs.length; cIdx++) {
        const start = Math.max(0, Math.min(specs[cIdx].startGlobalIndex, snapshot.length - 1));
        const end =
          cIdx + 1 < specs.length
            ? Math.max(start + 1, Math.min(specs[cIdx + 1].startGlobalIndex, snapshot.length))
            : snapshot.length;
        const slice = snapshot.slice(start, end);
        if (slice.length === 0) continue;

        const chWords = slice.reduce((s, p) => s + p.wordCount, 0);
        const chDuration = estimateDurationSec(chWords);
        totalWords += chWords;

        const [chRow] = await db
          .insert(chapters)
          .values({
            bookId,
            chapterIndex: newChapterRows.length,
            title: specs[cIdx].title,
            wordCount: chWords,
            paragraphCount: slice.length,
            estimatedDurationSec: chDuration,
          })
          .returning();

        const paraBatch = slice.map((p, pIdx) => ({
          bookId,
          chapterId: chRow.id,
          chapterIndex: newChapterRows.length,
          paragraphIndex: pIdx,
          globalIndex: start + pIdx,
          kind: p.kind,
          text: p.text,
          wordCount: p.wordCount,
        }));

        for (let i = 0; i < paraBatch.length; i += 200) {
          await db.insert(paragraphs).values(paraBatch.slice(i, i + 200));
        }

        newChapterRows.push({
          id: chRow.id,
          bookId: chRow.bookId,
          chapterIndex: chRow.chapterIndex,
          title: chRow.title,
          wordCount: chRow.wordCount,
          paragraphCount: chRow.paragraphCount,
          estimatedDurationSec: chRow.estimatedDurationSec,
        });
      }

      await db
        .update(books)
        .set({
          totalChapters: newChapterRows.length,
          totalWords,
          estimatedDurationSec: estimateDurationSec(totalWords),
          lastChapterIndex: 0,
          lastParagraphIndex: 0,
          lastAudioTimeSec: 0,
          progressPercent: 0,
          updatedAt: new Date(),
        })
        .where(eq(books.id, bookId));

      res.json({ chapters: newChapterRows });
    } catch (error) {
      console.error('PUT /api/books/:id/chapters/reorganize error:', error);
      res.status(500).json({ error: 'Unable to reorganize chapters.' });
    }
  },
);

// Save playback/reading progress + record listening history
const progressSchema = z.object({
  chapterIndex: z.number().int().min(0),
  paragraphIndex: z.number().int().min(0),
  audioTimeSec: z.number().min(0).default(0),
  progressPercent: z.number().min(0).max(100),
  chapterTitle: z.string().max(200).optional(),
  deltaListeningSec: z.number().int().min(0).max(3600).optional(),
});

app.put('/api/books/:id/progress', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookId = parsePositiveInt(req.params.id);
    if (!bookId) {
      res.status(400).json({ error: 'Invalid book ID.' });
      return;
    }
    const parsed = progressSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid progress payload.' });
      return;
    }
    const user = await resolveDbUser(req);
    const [existing] = await db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, user.id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }

    const now = new Date();
    const clampedPct = Number(Math.min(100, Math.max(0, parsed.data.progressPercent)).toFixed(2));
    await db
      .update(books)
      .set({
        lastChapterIndex: parsed.data.chapterIndex,
        lastParagraphIndex: parsed.data.paragraphIndex,
        lastAudioTimeSec: parsed.data.audioTimeSec,
        progressPercent: clampedPct,
        lastOpenedAt: now,
        updatedAt: now,
      })
      .where(eq(books.id, bookId));

    // Record / coalesce recent listening history entry within last 15 minutes for same book + chapter
    const delta = parsed.data.deltaListeningSec ?? 0;
    if (delta > 0 || parsed.data.chapterTitle) {
      const [latest] = await db
        .select()
        .from(listeningHistory)
        .where(
          and(
            eq(listeningHistory.userId, user.id),
            eq(listeningHistory.bookId, bookId),
            eq(listeningHistory.chapterIndex, parsed.data.chapterIndex),
          ),
        )
        .orderBy(desc(listeningHistory.listenedAt))
        .limit(1);

      const isRecent =
        latest && now.getTime() - latest.listenedAt.getTime() < 15 * 60 * 1000;

      if (isRecent && latest) {
        await db
          .update(listeningHistory)
          .set({
            paragraphIndex: parsed.data.paragraphIndex,
            durationSec: latest.durationSec + delta,
            listenedAt: now,
          })
          .where(eq(listeningHistory.id, latest.id));
      } else {
        let chTitle = parsed.data.chapterTitle || `Chapter ${parsed.data.chapterIndex + 1}`;
        if (!parsed.data.chapterTitle) {
          const [ch] = await db
            .select({ title: chapters.title })
            .from(chapters)
            .where(and(eq(chapters.bookId, bookId), eq(chapters.chapterIndex, parsed.data.chapterIndex)))
            .limit(1);
          if (ch) chTitle = ch.title;
        }
        await db.insert(listeningHistory).values({
          userId: user.id,
          bookId,
          chapterIndex: parsed.data.chapterIndex,
          chapterTitle: chTitle,
          paragraphIndex: parsed.data.paragraphIndex,
          durationSec: delta,
          listenedAt: now,
        });
      }
    }

    res.json({ saved: true, progressPercent: clampedPct });
  } catch (error) {
    console.error('PUT /api/books/:id/progress error:', error);
    res.status(500).json({ error: 'Unable to save progress.' });
  }
});

// Signed embedded cover endpoint (works in <img> and lock-screen MediaSession artwork)
app.get('/api/books/:id/cover', async (req: Request, res: Response) => {
  try {
    const bookId = parsePositiveInt(req.params.id);
    const token = typeof req.query.t === 'string' ? req.query.t : '';
    if (!bookId || !token) {
      res.status(401).send('Unauthorized');
      return;
    }
    const verified = verifyScopedToken(token, 'cover', bookId);
    if (!verified) {
      res.status(401).send('Invalid or expired cover token');
      return;
    }

    const [book] = await db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, verified.userId)))
      .limit(1);

    if (!book || book.coverType !== 'embedded') {
      res.status(404).send('Cover not found');
      return;
    }

    const fullPath = resolveSafePath(COVERS_DIR, book.coverValue);
    if (!fs.existsSync(fullPath)) {
      res.status(404).send('Cover file missing');
      return;
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(fullPath);
  } catch (error) {
    console.error('GET /api/books/:id/cover error:', error);
    res.status(500).send('Error loading cover');
  }
});

// Stream TTS WAV audio with HTTP Range (206 Partial Content) support
app.get('/api/tts/audio/:paragraphId', async (req: Request, res: Response) => {
  try {
    const paragraphId = parsePositiveInt(req.params.paragraphId);
    const token = typeof req.query.t === 'string' ? req.query.t : '';
    const requestedVoice = typeof req.query.voice === 'string' ? req.query.voice : 'Kore';

    if (!paragraphId || !token) {
      res.status(401).json({ error: 'Unauthorized audio request.' });
      return;
    }
    const verified = verifyScopedToken(token, 'audio', paragraphId);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired audio token.' });
      return;
    }

    const [row] = await withDbRetry(() =>
      db
        .select({
          id: paragraphs.id,
          text: paragraphs.text,
          userId: books.userId,
        })
        .from(paragraphs)
        .innerJoin(books, eq(paragraphs.bookId, books.id))
        .where(eq(paragraphs.id, paragraphId))
        .limit(1),
    );

    if (!row || row.userId !== verified.userId) {
      res.status(404).json({ error: 'Paragraph not found.' });
      return;
    }

    const { fullPath, mimeType } = await getOrSynthesizeSpeech({
      text: row.text,
      voice: requestedVoice,
    });

    const stat = fs.statSync(fullPath);
    const fileSize = stat.size;
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', mimeType || 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=86400');

    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
        if (start >= fileSize || start > end) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const chunkSize = end - start + 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', chunkSize);
        fs.createReadStream(fullPath, { start, end }).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', fileSize);
    fs.createReadStream(fullPath).pipe(res);
  } catch (error) {
    console.error('GET /api/tts/audio/:paragraphId error:', error);
    const message =
      error instanceof Error ? error.message : 'Unable to generate speech audio.';
    res.status(502).json({ error: message });
  }
});

// Prefetch upcoming paragraphs into server TTS cache for gapless chapter transitions
const prefetchSchema = z.object({
  paragraphIds: z.array(z.number().int().positive()).min(1).max(3),
  voice: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-zA-Z0-9_:-]+$/)
    .default('Kore'),
});

app.post('/api/tts/prefetch', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = prefetchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid prefetch request.' });
      return;
    }
    const user = await resolveDbUser(req);
    const ids = parsed.data.paragraphIds;
    const voice = parsed.data.voice;

    // Fire-and-forget cache warm after verifying ownership
    res.json({ queued: ids.length });

    setImmediate(async () => {
      for (const pid of ids) {
        try {
          const [row] = await db
            .select({ text: paragraphs.text, userId: books.userId })
            .from(paragraphs)
            .innerJoin(books, eq(paragraphs.bookId, books.id))
            .where(eq(paragraphs.id, pid))
            .limit(1);
          if (row && row.userId === user.id) {
            await getOrSynthesizeSpeech({ text: row.text, voice });
          }
        } catch (err) {
          console.warn(`Prefetch skipped for paragraph ${pid}:`, err);
        }
      }
    });
  } catch (error) {
    console.error('POST /api/tts/prefetch error:', error);
    res.status(500).json({ error: 'Prefetch failed.' });
  }
});

// Bookmarks
app.get('/api/bookmarks', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveDbUser(req);
    const rows = await db
      .select({
        id: bookmarks.id,
        bookId: bookmarks.bookId,
        chapterIndex: bookmarks.chapterIndex,
        paragraphIndex: bookmarks.paragraphIndex,
        chapterTitle: bookmarks.chapterTitle,
        excerpt: bookmarks.excerpt,
        note: bookmarks.note,
        createdAt: bookmarks.createdAt,
        bookTitle: books.title,
        bookCoverType: books.coverType,
        bookCoverValue: books.coverValue,
      })
      .from(bookmarks)
      .innerJoin(books, eq(bookmarks.bookId, books.id))
      .where(eq(bookmarks.userId, user.id))
      .orderBy(desc(bookmarks.createdAt));

    res.json({
      bookmarks: rows.map((r) => ({
        id: r.id,
        bookId: r.bookId,
        bookTitle: r.bookTitle,
        bookCoverUrl:
          r.bookCoverType === 'embedded'
            ? `/api/books/${r.bookId}/cover?t=${encodeURIComponent(signScopedToken('cover', r.bookId, user.id))}`
            : r.bookCoverValue,
        chapterIndex: r.chapterIndex,
        paragraphIndex: r.paragraphIndex,
        chapterTitle: r.chapterTitle,
        excerpt: r.excerpt,
        note: r.note,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('GET /api/bookmarks error:', error);
    res.status(500).json({ error: 'Unable to load bookmarks.' });
  }
});

const createBookmarkSchema = z.object({
  bookId: z.number().int().positive(),
  chapterIndex: z.number().int().min(0),
  paragraphIndex: z.number().int().min(0),
  chapterTitle: z.string().trim().min(1).max(200),
  excerpt: z.string().trim().min(1).max(600),
  note: z.string().trim().max(500).optional(),
});

app.post('/api/bookmarks', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = createBookmarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bookmark payload.' });
      return;
    }
    const user = await resolveDbUser(req);
    const [book] = await db
      .select({ id: books.id })
      .from(books)
      .where(and(eq(books.id, parsed.data.bookId), eq(books.userId, user.id)))
      .limit(1);

    if (!book) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }

    // Avoid duplicate bookmark at same paragraph
    const [existing] = await db
      .select()
      .from(bookmarks)
      .where(
        and(
          eq(bookmarks.userId, user.id),
          eq(bookmarks.bookId, parsed.data.bookId),
          eq(bookmarks.chapterIndex, parsed.data.chapterIndex),
          eq(bookmarks.paragraphIndex, parsed.data.paragraphIndex),
        ),
      )
      .limit(1);

    if (existing) {
      res.json({
        bookmark: {
          id: existing.id,
          bookId: existing.bookId,
          chapterIndex: existing.chapterIndex,
          paragraphIndex: existing.paragraphIndex,
          chapterTitle: existing.chapterTitle,
          excerpt: existing.excerpt,
          note: existing.note,
          createdAt: existing.createdAt.toISOString(),
        },
        alreadyExists: true,
      });
      return;
    }

    const [created] = await db
      .insert(bookmarks)
      .values({
        userId: user.id,
        bookId: parsed.data.bookId,
        chapterIndex: parsed.data.chapterIndex,
        paragraphIndex: parsed.data.paragraphIndex,
        chapterTitle: parsed.data.chapterTitle,
        excerpt: parsed.data.excerpt,
        note: parsed.data.note ?? '',
      })
      .returning();

    res.status(201).json({
      bookmark: {
        id: created.id,
        bookId: created.bookId,
        chapterIndex: created.chapterIndex,
        paragraphIndex: created.paragraphIndex,
        chapterTitle: created.chapterTitle,
        excerpt: created.excerpt,
        note: created.note,
        createdAt: created.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('POST /api/bookmarks error:', error);
    res.status(500).json({ error: 'Unable to save bookmark.' });
  }
});

app.delete('/api/bookmarks/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookmarkId = parsePositiveInt(req.params.id);
    if (!bookmarkId) {
      res.status(400).json({ error: 'Invalid bookmark ID.' });
      return;
    }
    const user = await resolveDbUser(req);
    const deleted = await db
      .delete(bookmarks)
      .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.userId, user.id)))
      .returning({ id: bookmarks.id });

    if (deleted.length === 0) {
      res.status(404).json({ error: 'Bookmark not found.' });
      return;
    }
    res.json({ deleted: true, id: bookmarkId });
  } catch (error) {
    console.error('DELETE /api/bookmarks/:id error:', error);
    res.status(500).json({ error: 'Unable to remove bookmark.' });
  }
});

// Listening history
app.get('/api/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveDbUser(req);
    const rows = await db
      .select({
        id: listeningHistory.id,
        bookId: listeningHistory.bookId,
        chapterIndex: listeningHistory.chapterIndex,
        chapterTitle: listeningHistory.chapterTitle,
        paragraphIndex: listeningHistory.paragraphIndex,
        durationSec: listeningHistory.durationSec,
        listenedAt: listeningHistory.listenedAt,
        bookTitle: books.title,
        bookAuthor: books.author,
        bookCoverType: books.coverType,
        bookCoverValue: books.coverValue,
      })
      .from(listeningHistory)
      .innerJoin(books, eq(listeningHistory.bookId, books.id))
      .where(eq(listeningHistory.userId, user.id))
      .orderBy(desc(listeningHistory.listenedAt))
      .limit(100);

    res.json({
      history: rows.map((h) => ({
        id: h.id,
        bookId: h.bookId,
        bookTitle: h.bookTitle,
        bookAuthor: h.bookAuthor,
        bookCoverUrl:
          h.bookCoverType === 'embedded'
            ? `/api/books/${h.bookId}/cover?t=${encodeURIComponent(signScopedToken('cover', h.bookId, user.id))}`
            : h.bookCoverValue,
        chapterIndex: h.chapterIndex,
        chapterTitle: h.chapterTitle,
        paragraphIndex: h.paragraphIndex,
        durationSec: h.durationSec,
        listenedAt: h.listenedAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('GET /api/history error:', error);
    res.status(500).json({ error: 'Unable to load listening history.' });
  }
});

app.delete('/api/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveDbUser(req);
    await db.delete(listeningHistory).where(eq(listeningHistory.userId, user.id));
    res.json({ cleared: true });
  } catch (error) {
    console.error('DELETE /api/history error:', error);
    res.status(500).json({ error: 'Unable to clear history.' });
  }
});

// Mount Vite middleware in dev, serve dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`QUANT server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start QUANT server:', err);
  process.exit(1);
});
