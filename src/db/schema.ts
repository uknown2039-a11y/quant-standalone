import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  preferredVoice: text('preferred_voice').notNull().default('Kore'),
  preferredSpeed: doublePrecision('preferred_speed').notNull().default(1.0),
  readingTheme: text('reading_theme').notNull().default('dark'),
  readingFontSize: integer('reading_font_size').notNull().default(18),
  readingWidth: text('reading_width').notNull().default('normal'),
  autoScroll: boolean('auto_scroll').notNull().default(true),
  continuousPlayback: boolean('continuous_playback').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const books = pgTable(
  'books',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    author: text('author').notNull().default('Unknown Author'),
    format: text('format').notNull(), // 'pdf' | 'epub' | 'txt' | 'docx'
    originalFilename: text('original_filename').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    storagePath: text('storage_path').notNull(),
    coverType: text('cover_type').notNull().default('preset'), // 'embedded' | 'preset'
    coverValue: text('cover_value').notNull(),
    processingStatus: text('processing_status').notNull().default('pending'), // 'pending' | 'processing' | 'ready' | 'failed'
    processingStage: text('processing_stage').notNull().default('Queued for extraction'),
    processingError: text('processing_error'),
    usedOcr: boolean('used_ocr').notNull().default(false),
    totalChapters: integer('total_chapters').notNull().default(0),
    totalParagraphs: integer('total_paragraphs').notNull().default(0),
    totalWords: integer('total_words').notNull().default(0),
    estimatedDurationSec: integer('estimated_duration_sec').notNull().default(0),
    lastChapterIndex: integer('last_chapter_index').notNull().default(0),
    lastParagraphIndex: integer('last_paragraph_index').notNull().default(0),
    lastAudioTimeSec: doublePrecision('last_audio_time_sec').notNull().default(0),
    progressPercent: doublePrecision('progress_percent').notNull().default(0),
    lastOpenedAt: timestamp('last_opened_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('books_user_id_idx').on(table.userId)],
);

export const chapters = pgTable(
  'chapters',
  {
    id: serial('id').primaryKey(),
    bookId: integer('book_id')
      .references(() => books.id, { onDelete: 'cascade' })
      .notNull(),
    chapterIndex: integer('chapter_index').notNull(),
    title: text('title').notNull(),
    wordCount: integer('word_count').notNull().default(0),
    paragraphCount: integer('paragraph_count').notNull().default(0),
    estimatedDurationSec: integer('estimated_duration_sec').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('chapters_book_idx_unique').on(table.bookId, table.chapterIndex)],
);

export const paragraphs = pgTable(
  'paragraphs',
  {
    id: serial('id').primaryKey(),
    bookId: integer('book_id')
      .references(() => books.id, { onDelete: 'cascade' })
      .notNull(),
    chapterId: integer('chapter_id')
      .references(() => chapters.id, { onDelete: 'cascade' })
      .notNull(),
    chapterIndex: integer('chapter_index').notNull(),
    paragraphIndex: integer('paragraph_index').notNull(),
    globalIndex: integer('global_index').notNull(),
    kind: text('kind').notNull().default('paragraph'), // 'heading' | 'subheading' | 'paragraph'
    text: text('text').notNull(),
    wordCount: integer('word_count').notNull().default(0),
  },
  (table) => [
    index('paragraphs_book_chapter_idx').on(table.bookId, table.chapterIndex, table.paragraphIndex),
  ],
);

export const bookmarks = pgTable(
  'bookmarks',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    bookId: integer('book_id')
      .references(() => books.id, { onDelete: 'cascade' })
      .notNull(),
    chapterIndex: integer('chapter_index').notNull(),
    paragraphIndex: integer('paragraph_index').notNull(),
    chapterTitle: text('chapter_title').notNull(),
    excerpt: text('excerpt').notNull(),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('bookmarks_user_book_idx').on(table.userId, table.bookId)],
);

export const listeningHistory = pgTable(
  'listening_history',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    bookId: integer('book_id')
      .references(() => books.id, { onDelete: 'cascade' })
      .notNull(),
    chapterIndex: integer('chapter_index').notNull(),
    chapterTitle: text('chapter_title').notNull(),
    paragraphIndex: integer('paragraph_index').notNull(),
    durationSec: integer('duration_sec').notNull().default(0),
    listenedAt: timestamp('listened_at').defaultNow().notNull(),
  },
  (table) => [index('listening_history_user_idx').on(table.userId, table.listenedAt)],
);

export const ttsAudioCache = pgTable('tts_audio_cache', {
  id: serial('id').primaryKey(),
  cacheKey: text('cache_key').notNull().unique(),
  provider: text('provider').notNull().default('gemini'),
  voice: text('voice').notNull(),
  mimeType: text('mime_type').notNull().default('audio/wav'),
  filePath: text('file_path').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  durationSec: doublePrecision('duration_sec').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  books: many(books),
  bookmarks: many(bookmarks),
  listeningHistory: many(listeningHistory),
}));

export const booksRelations = relations(books, ({ one, many }) => ({
  owner: one(users, {
    fields: [books.userId],
    references: [users.id],
  }),
  chapters: many(chapters),
  paragraphs: many(paragraphs),
  bookmarks: many(bookmarks),
  listeningHistory: many(listeningHistory),
}));

export const chaptersRelations = relations(chapters, ({ one, many }) => ({
  book: one(books, {
    fields: [chapters.bookId],
    references: [books.id],
  }),
  paragraphs: many(paragraphs),
}));

export const paragraphsRelations = relations(paragraphs, ({ one }) => ({
  book: one(books, {
    fields: [paragraphs.bookId],
    references: [books.id],
  }),
  chapter: one(chapters, {
    fields: [paragraphs.chapterId],
    references: [chapters.id],
  }),
}));

export const bookmarksRelations = relations(bookmarks, ({ one }) => ({
  user: one(users, {
    fields: [bookmarks.userId],
    references: [users.id],
  }),
  book: one(books, {
    fields: [bookmarks.bookId],
    references: [books.id],
  }),
}));

export const listeningHistoryRelations = relations(listeningHistory, ({ one }) => ({
  user: one(users, {
    fields: [listeningHistory.userId],
    references: [users.id],
  }),
  book: one(books, {
    fields: [listeningHistory.bookId],
    references: [books.id],
  }),
}));
