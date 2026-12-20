import { useCallback, useEffect, useState } from 'react';
import {
  Home,
  Library,
  Bookmark,
  Clock,
  Settings,
  Upload,
  X,
  Sun,
  Moon,
  Loader2,
  LogOut,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { AudioPlayerProvider, useAudioPlayer } from './context/AudioPlayerContext.tsx';
import { authFetch } from './lib/firebase.ts';
import type { BookDTO, BookFormat } from './shared/types.ts';
import { QuantLogo } from './components/QuantLogo.tsx';
import { SignInView } from './components/SignInView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import { ReaderView } from './components/ReaderView.tsx';
import { BookmarksView } from './components/BookmarksView.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { UploadModal } from './components/UploadModal.tsx';
import { MiniPlayer } from './components/MiniPlayer.tsx';

type ActiveRoute =
  | { view: 'dashboard' }
  | { view: 'library' }
  | { view: 'bookmarks' }
  | { view: 'history' }
  | { view: 'settings' }
  | { view: 'reader'; bookId: number; chapterIndex?: number; paragraphIndex?: number };

function QuantShell() {
  const { firebaseUser, profile, loading, updatePreferences, signOut } = useAuth();
  const player = useAudioPlayer();

  const [route, setRoute] = useState<ActiveRoute>({ view: 'dashboard' });
  const [navOpen, setNavOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  // Full books list (used on Home directly and filtered on Library)
  const [allBooks, setAllBooks] = useState<BookDTO[]>([]);
  const [allBooksLoading, setAllBooksLoading] = useState(true);

  const [libraryBooks, setLibraryBooks] = useState<BookDTO[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'all' | BookFormat>('all');

  const fetchAllBooks = useCallback(
    async (silent = false) => {
      if (!firebaseUser) return;
      if (!silent) setAllBooksLoading(true);
      try {
        const res = await authFetch('/api/books');
        if (res.ok) {
          const data = await res.json();
          setAllBooks(data.books ?? []);
        }
      } catch (err) {
        console.error('Books fetch error:', err);
      } finally {
        if (!silent) setAllBooksLoading(false);
      }
    },
    [firebaseUser],
  );

  const fetchLibrary = useCallback(
    async (silent = false) => {
      if (!firebaseUser) return;
      if (!silent) setLibraryLoading(true);
      try {
        const params = new URLSearchParams();
        if (searchQuery.trim()) params.set('q', searchQuery.trim());
        if (formatFilter !== 'all') params.set('format', formatFilter);
        const query = params.toString();
        const res = await authFetch(`/api/books${query ? `?${query}` : ''}`);
        if (res.ok) {
          const data = await res.json();
          setLibraryBooks(data.books ?? []);
        }
      } catch (err) {
        console.error('Library fetch error:', err);
      } finally {
        if (!silent) setLibraryLoading(false);
      }
    },
    [firebaseUser, searchQuery, formatFilter],
  );

  useEffect(() => {
    if (firebaseUser) {
      void fetchAllBooks();
      void fetchLibrary();
    }
  }, [firebaseUser, fetchAllBooks, fetchLibrary]);

  // Auto-poll while any book is still extracting text or running OCR
  const hasProcessingBooks = allBooks.some(
    (b) => b.processingStatus === 'pending' || b.processingStatus === 'processing',
  );

  useEffect(() => {
    if (!firebaseUser || !hasProcessingBooks) return;
    const id = window.setInterval(() => {
      void fetchAllBooks(true);
      void fetchLibrary(true);
    }, 2500);
    return () => window.clearInterval(id);
  }, [firebaseUser, hasProcessingBooks, fetchAllBooks, fetchLibrary]);

  const refreshAll = useCallback(() => {
    void fetchAllBooks(true);
    void fetchLibrary(true);
  }, [fetchAllBooks, fetchLibrary]);

  const openBook = useCallback(
    (book: BookDTO, chapterIndex?: number, paragraphIndex?: number) => {
      setRoute({ view: 'reader', bookId: book.id, chapterIndex, paragraphIndex });
      setNavOpen(false);
    },
    [],
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-[#d60000] flex flex-col items-center justify-center gap-6">
        <QuantLogo heightClass="h-12" />
        <Loader2 className="w-6 h-6 animate-spin text-black" />
      </div>
    );
  }

  if (!firebaseUser) {
    return <SignInView />;
  }

  const navItems: Array<{
    id: Exclude<ActiveRoute['view'], 'reader'>;
    label: string;
    icon: typeof Home;
  }> = [
    { id: 'dashboard', label: 'Home', icon: Home },
    { id: 'library', label: 'Library', icon: Library },
    { id: 'bookmarks', label: 'Bookmarks', icon: Bookmark },
    { id: 'history', label: 'History', icon: Clock },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const isDark = (profile?.readingTheme ?? 'dark') === 'dark';
  const currentViewLabel =
    route.view === 'reader'
      ? 'Reader'
      : navItems.find((n) => n.id === route.view)?.label ?? 'Home';

  const isHome = route.view === 'dashboard';

  return (
    <div className="min-h-screen bg-[#F6F6F4] dark:bg-[#0B0B0C] text-[#111113] dark:text-[#F2F2F0]">
      {/* Slide-out Navigation Drawer (shared across Home & interior pages) */}
      {navOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px]"
          onClick={() => setNavOpen(false)}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-black text-white flex flex-col transition-transform duration-200 ${
          navOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Main navigation"
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/10 shrink-0">
          <button
            onClick={() => {
              setRoute({ view: 'dashboard' });
              setNavOpen(false);
            }}
            className="cursor-pointer"
            aria-label="QUANT Home"
          >
            <QuantLogo variant="red-on-dark" heightClass="h-5" />
          </button>
          <button
            onClick={() => setNavOpen(false)}
            className="p-2 text-white/70 hover:text-white cursor-pointer"
            aria-label="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-6 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              route.view === item.id || (route.view === 'reader' && item.id === 'library');
            return (
              <button
                key={item.id}
                onClick={() => {
                  setRoute({ view: item.id });
                  setNavOpen(false);
                  if (item.id === 'dashboard') void fetchAllBooks(true);
                  if (item.id === 'library') void fetchLibrary(true);
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#d60000] text-black font-semibold'
                    : 'text-white/80 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2 shrink-0">
          <button
            onClick={() => void updatePreferences({ readingTheme: isDark ? 'light' : 'dark' })}
            className="w-full flex items-center justify-between px-4 py-2.5 rounded-md text-xs text-white/75 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <span>{isDark ? 'Dark reader theme' : 'Light reader theme'}</span>
            {isDark ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={() => {
              setNavOpen(false);
              void signOut();
            }}
            className="w-full flex items-center gap-2.5 px-4 py-2.5 rounded-md text-xs text-white/75 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>

          {profile && (
            <div className="px-4 pt-2">
              <p className="text-xs font-medium text-white truncate">
                {profile.displayName || profile.email}
              </p>
              <p className="text-[11px] text-white/50 truncate">{profile.email}</p>
            </div>
          )}
        </div>
      </aside>

      {/* Home Route: Exact minimalist full-bleed #d60000 UI */}
      {isHome ? (
        <DashboardView
          books={allBooks}
          loading={allBooksLoading}
          onOpenMenu={() => setNavOpen(true)}
          onOpenBook={(book) => openBook(book)}
          onBooksChanged={refreshAll}
        />
      ) : (
        /* Interior Pages (Library, Reader, Bookmarks, History, Settings) */
        <div className="min-h-screen flex flex-col">
          <header className="sticky top-0 z-20 h-14 px-4 sm:px-8 flex items-center justify-between gap-4 border-b border-black/10 dark:border-white/[0.08] bg-[#F6F6F4]/90 dark:bg-[#0B0B0C]/90 backdrop-blur-md shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => setNavOpen(true)}
                aria-label="Open menu"
                className="flex flex-col justify-center gap-[5px] w-9 h-9 shrink-0 cursor-pointer hover:opacity-75 transition-opacity"
              >
                <span className="block w-6 h-[3px] bg-[#111113] dark:bg-white" />
                <span className="block w-6 h-[3px] bg-[#111113] dark:bg-white" />
              </button>
              <span className="text-xs font-medium text-[#6B6B72] dark:text-[#8E8E95] whitespace-nowrap">
                QUANT / <span className="text-[#111113] dark:text-white">{currentViewLabel}</span>
              </span>
            </div>

            <button
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#d60000] hover:bg-[#b20000] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload</span>
            </button>
          </header>

          <main
            className={`flex-1 p-4 sm:p-8 max-w-[1320px] w-full mx-auto ${
              player.activeBook && route.view !== 'reader' ? 'pb-28' : 'pb-12'
            }`}
          >
            {route.view === 'library' && (
              <LibraryView
                books={libraryBooks}
                loading={libraryLoading}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                formatFilter={formatFilter}
                onFormatFilterChange={setFormatFilter}
                onUploadClick={() => setUploadOpen(true)}
                onOpenBook={(book) => openBook(book)}
                onBooksChanged={refreshAll}
              />
            )}

            {route.view === 'reader' && (
              <ReaderView
                bookId={route.bookId}
                initialChapterIndex={route.chapterIndex}
                initialParagraphIndex={route.paragraphIndex}
                onBack={() => {
                  setRoute({ view: 'dashboard' });
                  refreshAll();
                }}
                onBookUpdated={refreshAll}
              />
            )}

            {route.view === 'bookmarks' && (
              <BookmarksView
                onJumpToBookmark={(bookId, chapterIndex, paragraphIndex) =>
                  setRoute({ view: 'reader', bookId, chapterIndex, paragraphIndex })
                }
              />
            )}

            {route.view === 'history' && (
              <HistoryView
                onResumeEntry={(bookId, chapterIndex, paragraphIndex) =>
                  setRoute({ view: 'reader', bookId, chapterIndex, paragraphIndex })
                }
              />
            )}

            {route.view === 'settings' && <SettingsView />}
          </main>
        </div>
      )}

      {/* Persistent Bottom Mini-Player & Expandable Dedicated Player */}
      <MiniPlayer
        onOpenReader={(bookId, chapterIndex) =>
          setRoute({ view: 'reader', bookId, chapterIndex })
        }
      />

      {/* Upload Modal (for interior views) */}
      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => {
          refreshAll();
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AudioPlayerProvider>
        <QuantShell />
      </AudioPlayerProvider>
    </AuthProvider>
  );
}
