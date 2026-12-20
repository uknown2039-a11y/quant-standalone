import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  List,
  Play,
  Pause,
  Bookmark,
  Sun,
  Moon,
  SlidersHorizontal,
  X,
  Loader2,
  Check,
  ChevronLeft,
  ChevronRight,
  Wand2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useAudioPlayer } from '../context/AudioPlayerContext.tsx';
import {
  formatHumanDuration,
  type BookDTO,
  type BookmarkDTO,
  type ChapterDTO,
  type ParagraphDTO,
  type ReadingWidth,
} from '../shared/types.ts';
import { ChapterOrganizerModal } from './ChapterOrganizerModal.tsx';

interface ReaderViewProps {
  bookId: number;
  initialChapterIndex?: number;
  initialParagraphIndex?: number;
  onBack: () => void;
  onBookUpdated: () => void;
}

const WIDTH_CLASSES: Record<ReadingWidth, string> = {
  narrow: 'max-w-[54ch]',
  normal: 'max-w-[68ch]',
  wide: 'max-w-[84ch]',
};

export function ReaderView({
  bookId,
  initialChapterIndex,
  initialParagraphIndex,
  onBack,
  onBookUpdated,
}: ReaderViewProps) {
  const { profile, updatePreferences } = useAuth();
  const player = useAudioPlayer();

  const [book, setBook] = useState<BookDTO | null>(null);
  const [chapters, setChapters] = useState<ChapterDTO[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkDTO[]>([]);
  const [viewChapterIndex, setViewChapterIndex] = useState(0);
  const [paragraphs, setParagraphs] = useState<ParagraphDTO[]>([]);
  const [loadingBook, setLoadingBook] = useState(true);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [formattingAi, setFormattingAi] = useState(false);
  const [justBookmarkedKey, setJustBookmarkedKey] = useState<string | null>(null);

  const paraRefs = useRef<Map<number, HTMLElement>>(new Map());

  const readingTheme = profile?.readingTheme ?? 'dark';
  const fontSize = profile?.readingFontSize ?? 18;
  const readingWidth = profile?.readingWidth ?? 'normal';
  const autoScroll = profile?.autoScroll ?? true;

  const isPlayerOnThisBook = player.activeBook?.id === bookId;
  const isPlayerOnThisChapter =
    isPlayerOnThisBook && player.currentChapterIndex === viewChapterIndex;

  const loadBook = useCallback(async () => {
    setLoadingBook(true);
    setError(null);
    try {
      const res = await authFetch(`/api/books/${bookId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load book.');
      const loadedBook: BookDTO = data.book;
      const loadedChapters: ChapterDTO[] = data.chapters ?? [];
      setBook(loadedBook);
      setChapters(loadedChapters);
      setBookmarks(data.bookmarks ?? []);

      const startCh = Math.max(
        0,
        Math.min(
          initialChapterIndex ?? loadedBook.lastChapterIndex ?? 0,
          Math.max(0, loadedChapters.length - 1),
        ),
      );
      setViewChapterIndex(startCh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load book.');
    } finally {
      setLoadingBook(false);
    }
  }, [bookId, initialChapterIndex]);

  useEffect(() => {
    void loadBook();
  }, [loadBook]);

  const loadChapter = useCallback(
    async (chIdx: number) => {
      if (chapters.length === 0) return;
      setLoadingChapter(true);
      try {
        const res = await authFetch(`/api/books/${bookId}/chapters/${chIdx}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load chapter.');
        setParagraphs(data.paragraphs ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load chapter text.');
      } finally {
        setLoadingChapter(false);
      }
    },
    [bookId, chapters.length],
  );

  useEffect(() => {
    if (!loadingBook && chapters.length > 0) {
      void loadChapter(viewChapterIndex);
    }
  }, [loadingBook, chapters.length, viewChapterIndex, loadChapter]);

  // Follow audio playback across chapter transitions automatically
  useEffect(() => {
    if (isPlayerOnThisBook && player.currentChapterIndex !== viewChapterIndex) {
      setViewChapterIndex(player.currentChapterIndex);
    }
  }, [isPlayerOnThisBook, player.currentChapterIndex]);

  // Auto-scroll to currently spoken paragraph
  useEffect(() => {
    if (!autoScroll || !isPlayerOnThisChapter) return;
    const el = paraRefs.current.get(player.currentParagraphIndex);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [autoScroll, isPlayerOnThisChapter, player.currentParagraphIndex]);

  // Scroll to initial bookmarked paragraph when jumping in from Bookmarks/History
  useEffect(() => {
    if (initialParagraphIndex !== undefined && paragraphs.length > 0) {
      const el = paraRefs.current.get(initialParagraphIndex);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [initialParagraphIndex, paragraphs.length]);

  // Collapse chapter sidebar by default on narrow viewports
  useEffect(() => {
    if (window.innerWidth < 1024) setSidebarOpen(false);
  }, []);

  const handleParagraphClick = async (pIdx: number) => {
    if (!book) return;
    if (isPlayerOnThisBook) {
      await player.playParagraph(viewChapterIndex, pIdx);
    } else {
      await player.loadAndPlayBook(book, {
        chapterIndex: viewChapterIndex,
        paragraphIndex: pIdx,
        autoPlay: true,
        chapters,
      });
    }
  };

  const handlePlayChapterButton = async () => {
    if (!book) return;
    if (isPlayerOnThisChapter) {
      player.togglePlayPause();
      return;
    }
    if (isPlayerOnThisBook) {
      await player.playParagraph(viewChapterIndex, 0);
    } else {
      await player.loadAndPlayBook(book, {
        chapterIndex: viewChapterIndex,
        paragraphIndex:
          viewChapterIndex === book.lastChapterIndex ? book.lastParagraphIndex : 0,
        autoPlay: true,
        chapters,
      });
    }
  };

  const handleBookmark = async (para: ParagraphDTO) => {
    if (!book) return;
    const ch = chapters[viewChapterIndex];
    if (!ch) return;
    try {
      const res = await authFetch('/api/bookmarks', {
        method: 'POST',
        body: JSON.stringify({
          bookId: book.id,
          chapterIndex: viewChapterIndex,
          paragraphIndex: para.paragraphIndex,
          chapterTitle: ch.title,
          excerpt: para.text.slice(0, 280),
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const key = `${viewChapterIndex}:${para.paragraphIndex}`;
        setJustBookmarkedKey(key);
        setTimeout(() => setJustBookmarkedKey(null), 1600);
        if (!data.alreadyExists && data.bookmark) {
          setBookmarks((prev) => [...prev, data.bookmark]);
        }
      }
    } catch {
      // ignore
    }
  };

  const handleReprocess = async (forceOcr: boolean) => {
    if (!book) return;
    player.invalidateBookCache(book.id);
    await authFetch(`/api/books/${book.id}/reprocess`, {
      method: 'POST',
      body: JSON.stringify({ forceOcr }),
    });
    onBookUpdated();
    onBack();
  };

  const handleFormatAi = async () => {
    if (!book || formattingAi) return;
    setFormattingAi(true);
    setError(null);
    try {
      player.invalidateBookCache(book.id);
      const res = await authFetch(`/api/books/${book.id}/format-ai`, {
        method: 'POST',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not start AI text formatting.');
      }
      onBookUpdated();
      onBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start AI text formatting.');
      setFormattingAi(false);
    }
  };

  if (loadingBook) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-6 h-6 animate-spin text-[#D90404]" />
      </div>
    );
  }

  if (error || !book) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center">
        <p className="text-sm text-[#D90404]">{error || 'Book not found.'}</p>
        <button
          onClick={onBack}
          className="mt-4 px-4 py-2 text-xs font-medium rounded-md border border-black/15 dark:border-white/15 cursor-pointer"
        >
          Return to library
        </button>
      </div>
    );
  }

  const currentChapter = chapters[viewChapterIndex] ?? null;
  const bookmarkedSet = new Set(bookmarks.map((b) => `${b.chapterIndex}:${b.paragraphIndex}`));

  return (
    <div className="flex flex-col h-[calc(100vh-56px)] -m-4 sm:-m-8 overflow-hidden">
      {/* Reader Toolbar */}
      <div className="shrink-0 h-14 px-4 sm:px-6 flex items-center justify-between gap-3 border-b border-black/10 dark:border-white/[0.08] bg-white dark:bg-[#111113]">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Back</span>
          </button>

          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className={`p-2 rounded-md cursor-pointer transition-colors shrink-0 ${
              sidebarOpen
                ? 'bg-black/10 dark:bg-white/10 text-[#111113] dark:text-white'
                : 'text-[#6B6B72] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white'
            }`}
            title="Toggle chapters"
            aria-label="Toggle chapters"
          >
            <List className="w-4 h-4" />
          </button>

          <div className="min-w-0 pl-1">
            <p className="text-xs font-semibold text-[#111113] dark:text-white truncate">
              {book.title}
            </p>
            <p className="text-[11px] text-[#6B6B72] dark:text-[#8E8E95] truncate tabular-nums">
              {currentChapter?.title ?? ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => void handlePlayChapterButton()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#D90404] hover:bg-[#B80303] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {isPlayerOnThisChapter && player.isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Listen</span>
              </>
            )}
          </button>

          <button
            onClick={() => void handleFormatAi()}
            disabled={formattingAi}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-black/15 dark:border-white/15 text-[#52525B] dark:text-[#D4D4D8] hover:text-[#111113] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/[0.08] disabled:opacity-50 text-xs font-medium cursor-pointer whitespace-nowrap"
            title="Format text with AI to repair broken words and spacing"
            aria-label="Format text with AI"
          >
            {formattingAi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">Format AI</span>
          </button>

          <button
            onClick={() =>
              void updatePreferences({ readingTheme: readingTheme === 'dark' ? 'light' : 'dark' })
            }
            className="p-2 rounded-md text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/[0.08] cursor-pointer"
            title={readingTheme === 'dark' ? 'Switch to light reading theme' : 'Switch to dark reading theme'}
            aria-label="Toggle reading theme"
          >
            {readingTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            onClick={() => setSettingsOpen((v) => !v)}
            className="p-2 rounded-md text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/[0.08] cursor-pointer"
            title="Reading display settings"
            aria-label="Reading display settings"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Typography Popover */}
      {settingsOpen && (
        <div className="absolute right-4 sm:right-6 top-28 z-40 w-72 bg-white dark:bg-[#18181B] border border-black/10 dark:border-white/12 rounded-lg shadow-2xl p-4 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#111113] dark:text-white">
              Reading display
            </span>
            <button
              onClick={() => setSettingsOpen(false)}
              className="text-[#6B6B72] hover:text-[#111113] dark:hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div>
            <div className="flex justify-between text-xs text-[#6B6B72] dark:text-[#8E8E95] mb-1.5">
              <span>Font size</span>
              <span className="font-mono tabular-nums text-[#111113] dark:text-white">{fontSize}px</span>
            </div>
            <input
              type="range"
              min={14}
              max={28}
              step={1}
              value={fontSize}
              onChange={(e) => void updatePreferences({ readingFontSize: Number(e.target.value) })}
              className="w-full quant-slider"
              style={{
                background: `linear-gradient(to right, #D90404 ${((fontSize - 14) / 14) * 100}%, rgba(128,128,134,0.25) ${((fontSize - 14) / 14) * 100}%)`,
                height: '4px',
                borderRadius: '9999px',
              }}
            />
          </div>

          <div>
            <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mb-1.5">Line width</p>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-black/[0.04] dark:bg-white/[0.05]">
              {(['narrow', 'normal', 'wide'] as ReadingWidth[]).map((w) => (
                <button
                  key={w}
                  onClick={() => void updatePreferences({ readingWidth: w })}
                  className={`py-1.5 text-xs capitalize rounded-[4px] cursor-pointer ${
                    readingWidth === w
                      ? 'bg-white dark:bg-[#232327] text-[#111113] dark:text-white font-medium shadow-xs'
                      : 'text-[#6B6B72] dark:text-[#8E8E95]'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between text-xs text-[#111113] dark:text-white cursor-pointer">
            <span>Auto-scroll with audio</span>
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => void updatePreferences({ autoScroll: e.target.checked })}
              className="accent-[#D90404] w-4 h-4 cursor-pointer"
            />
          </label>
        </div>
      )}

      {/* Body Split: Chapter Sidebar + Prose Canvas */}
      <div className="flex-1 flex overflow-hidden relative">
        {sidebarOpen && (
          <aside className="w-72 shrink-0 border-r border-black/10 dark:border-white/[0.08] bg-[#FBFBF9] dark:bg-[#0E0E10] flex flex-col overflow-hidden z-20 absolute inset-y-0 left-0 lg:static shadow-xl lg:shadow-none">
            <div className="px-4 py-3 border-b border-black/10 dark:border-white/[0.07] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#111113] dark:text-white tabular-nums">
                Chapters ({chapters.length})
              </span>
              <button
                onClick={() => setOrganizerOpen(true)}
                className="text-[11px] font-medium text-[#D90404] hover:text-[#B80303] cursor-pointer"
              >
                Organize
              </button>
            </div>

            <div className="flex-1 overflow-y-auto quant-scroll divide-y divide-black/5 dark:divide-white/[0.05]">
              {chapters.map((ch) => {
                const isViewing = ch.chapterIndex === viewChapterIndex;
                const isAudioChapter = isPlayerOnThisBook && ch.chapterIndex === player.currentChapterIndex;
                return (
                  <button
                    key={ch.id}
                    onClick={() => {
                      setViewChapterIndex(ch.chapterIndex);
                      if (window.innerWidth < 1024) setSidebarOpen(false);
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      isViewing
                        ? 'bg-[#D90404]/[0.08] text-[#111113] dark:text-white'
                        : 'text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/[0.03] dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`font-mono text-[11px] tabular-nums mt-0.5 shrink-0 ${
                          isViewing || isAudioChapter ? 'text-[#D90404] font-semibold' : 'text-[#8E8E95]'
                        }`}
                      >
                        {String(ch.chapterIndex + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-medium leading-snug line-clamp-2">{ch.title}</p>
                        <p className="text-[11px] text-[#8E8E95] mt-1 font-mono tabular-nums">
                          {formatHumanDuration(ch.estimatedDurationSec)} · {ch.paragraphCount} ¶
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* Distraction-free reading surface */}
        <div
          className={`flex-1 overflow-y-auto quant-scroll bg-[#FBFBF9] dark:bg-[#0B0B0C] ${
            player.activeBook ? 'pb-36' : 'pb-20'
          }`}
        >
          <div className={`mx-auto px-6 sm:px-10 py-10 sm:py-14 ${WIDTH_CLASSES[readingWidth]}`}>
            {currentChapter && (
              <header className="mb-10 pb-6 border-b border-black/10 dark:border-white/[0.08]">
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#D90404] tabular-nums">
                  Chapter {currentChapter.chapterIndex + 1} of {chapters.length}
                </p>
                <h1 className="mt-2 font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-[#111113] dark:text-[#F5F5F3] leading-tight">
                  {currentChapter.title}
                </h1>
                <p className="mt-2 text-xs text-[#6B6B72] dark:text-[#8E8E95] tabular-nums">
                  {currentChapter.wordCount.toLocaleString()} words ·{' '}
                  {formatHumanDuration(currentChapter.estimatedDurationSec)} listening time · Click any paragraph to listen
                </p>
              </header>
            )}

            {loadingChapter ? (
              <div className="space-y-4 animate-pulse">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-16 rounded bg-black/5 dark:bg-white/[0.04]" />
                ))}
              </div>
            ) : (
              <article className="space-y-2.5">
                {paragraphs.map((para) => {
                  const isActiveSpoken =
                    isPlayerOnThisChapter && player.currentParagraphIndex === para.paragraphIndex;
                  const key = `${viewChapterIndex}:${para.paragraphIndex}`;
                  const isBookmarked = bookmarkedSet.has(key);
                  const isFlashing = justBookmarkedKey === key;

                  return (
                    <div
                      key={para.id}
                      ref={(el) => {
                        if (el) paraRefs.current.set(para.paragraphIndex, el);
                        else paraRefs.current.delete(para.paragraphIndex);
                      }}
                      className={`group relative rounded-md px-3.5 py-2 -mx-3.5 transition-colors cursor-pointer ${
                        isActiveSpoken
                          ? 'bg-[#D90404]/[0.11] dark:bg-[#D90404]/[0.16] ring-1 ring-[#D90404]/35'
                          : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                      }`}
                      onClick={() => void handleParagraphClick(para.paragraphIndex)}
                    >
                      {para.kind === 'heading' ? (
                        <h2
                          className="font-serif font-semibold text-[#111113] dark:text-white leading-snug"
                          style={{ fontSize: `${Math.round(fontSize * 1.3)}px` }}
                        >
                          {para.text}
                        </h2>
                      ) : para.kind === 'subheading' ? (
                        <h3
                          className="font-serif font-semibold text-[#111113] dark:text-[#EDEDEA] leading-snug"
                          style={{ fontSize: `${Math.round(fontSize * 1.12)}px` }}
                        >
                          {para.text}
                        </h3>
                      ) : (
                        <p
                          className={`font-serif leading-[1.75] ${
                            isActiveSpoken
                              ? 'text-[#111113] dark:text-white'
                              : 'text-[#27272A] dark:text-[#D4D4D8]'
                          }`}
                          style={{ fontSize: `${fontSize}px` }}
                        >
                          {para.text}
                        </p>
                      )}

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleBookmark(para);
                        }}
                        className={`absolute top-2 right-2 p-1.5 rounded-md transition-opacity cursor-pointer ${
                          isBookmarked || isFlashing
                            ? 'opacity-100 text-[#D90404]'
                            : 'opacity-0 group-hover:opacity-100 text-[#8E8E95] hover:text-[#D90404]'
                        }`}
                        title={isBookmarked ? 'Bookmarked' : 'Bookmark paragraph'}
                        aria-label="Bookmark paragraph"
                      >
                        {isFlashing ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                        )}
                      </button>
                    </div>
                  );
                })}
              </article>
            )}

            {/* Chapter Navigation Footer */}
            {chapters.length > 1 && (
              <div className="mt-14 pt-8 border-t border-black/10 dark:border-white/[0.08] flex items-center justify-between gap-4">
                <button
                  disabled={viewChapterIndex === 0}
                  onClick={() => setViewChapterIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium text-[#111113] dark:text-white hover:bg-black/5 dark:hover:bg-white/[0.06] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous chapter</span>
                </button>

                <button
                  disabled={viewChapterIndex >= chapters.length - 1}
                  onClick={() => setViewChapterIndex((i) => Math.min(chapters.length - 1, i + 1))}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium text-[#111113] dark:text-white hover:bg-black/5 dark:hover:bg-white/[0.06] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <span>Next chapter</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <ChapterOrganizerModal
        open={organizerOpen}
        book={book}
        chapters={chapters}
        onClose={() => setOrganizerOpen(false)}
        onSaved={(updatedChapters) => {
          setChapters(updatedChapters);
          setViewChapterIndex(0);
          player.refreshActiveBookMetadata(book, updatedChapters);
          void loadChapter(0);
          onBookUpdated();
        }}
        onReprocess={handleReprocess}
        onFormatAi={handleFormatAi}
      />
    </div>
  );
}
