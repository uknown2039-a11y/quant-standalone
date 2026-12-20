import { useEffect, useState } from 'react';
import { Bookmark, Trash2, ArrowUpRight, Loader2 } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatRelativeDate, type BookmarkDTO } from '../shared/types.ts';
import { BookCover } from './BookCover.tsx';

interface BookmarksViewProps {
  onJumpToBookmark: (bookId: number, chapterIndex: number, paragraphIndex: number) => void;
}

export function BookmarksView({ onJumpToBookmark }: BookmarksViewProps) {
  const [items, setItems] = useState<BookmarkDTO[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/bookmarks');
      if (res.ok) {
        const data = await res.json();
        setItems(data.bookmarks ?? []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleDelete = async (id: number) => {
    const res = await authFetch(`/api/bookmarks/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setItems((prev) => prev.filter((b) => b.id !== id));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#111113] dark:text-white">
          Bookmarks
        </h1>
        <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-1 tabular-nums">
          {items.length} saved {items.length === 1 ? 'passage' : 'passages'}
        </p>
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-[#D90404]" />
        </div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center border border-dashed border-black/15 dark:border-white/15 rounded-lg">
          <Bookmark className="w-6 h-6 mx-auto text-[#8E8E95] mb-3" />
          <p className="text-sm font-medium text-[#111113] dark:text-white">No bookmarks yet</p>
          <p className="mt-1 text-xs text-[#6B6B72] dark:text-[#8E8E95]">
            Bookmark any paragraph while reading or listening to save it here.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-black/10 dark:divide-white/[0.08] border-t border-black/10 dark:border-white/[0.08]">
          {items.map((bm) => (
            <div key={bm.id} className="py-5 flex items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <BookCover
                  src={bm.bookCoverUrl || ''}
                  title={bm.bookTitle || 'Book'}
                  compact
                  showTitleOverlay={false}
                  className="w-10 h-14 rounded-[3px] shrink-0 border border-black/10 dark:border-white/10"
                />
                <div className="min-w-0">
                  <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] tabular-nums">
                    <span className="font-semibold text-[#111113] dark:text-white">{bm.bookTitle}</span>{' '}
                    · {bm.chapterTitle} · ¶{bm.paragraphIndex + 1} · {formatRelativeDate(bm.createdAt)}
                  </p>
                  <p className="mt-2 font-serif text-sm leading-relaxed text-[#27272A] dark:text-[#D4D4D8] max-w-2xl">
                    “{bm.excerpt}”
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => onJumpToBookmark(bm.bookId, bm.chapterIndex, bm.paragraphIndex)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-black/15 dark:border-white/15 text-[#111113] dark:text-white hover:bg-black/5 dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                >
                  <span>Open</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => void handleDelete(bm.id)}
                  className="p-2 text-[#6B6B72] hover:text-[#D90404] cursor-pointer"
                  aria-label="Delete bookmark"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
