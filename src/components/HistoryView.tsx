import { useEffect, useState } from 'react';
import { Clock, Trash2, ArrowUpRight, Loader2 } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatHumanDuration, formatRelativeDate, type ListeningHistoryDTO } from '../shared/types.ts';
import { BookCover } from './BookCover.tsx';

interface HistoryViewProps {
  onResumeEntry: (bookId: number, chapterIndex: number, paragraphIndex: number) => void;
}

export function HistoryView({ onResumeEntry }: HistoryViewProps) {
  const [items, setItems] = useState<ListeningHistoryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/history');
      if (res.ok) {
        const data = await res.json();
        setItems(data.history ?? []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleClear = async () => {
    setClearing(true);
    try {
      const res = await authFetch('/api/history', { method: 'DELETE' });
      if (res.ok) setItems([]);
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#111113] dark:text-white">
            Listening history
          </h1>
          <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-1">
            Recent reading and audio sessions across your library
          </p>
        </div>

        {items.length > 0 && (
          <button
            onClick={() => void handleClear()}
            disabled={clearing}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-black/15 dark:border-white/15 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#D90404] hover:border-[#D90404]/40 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{clearing ? 'Clearing…' : 'Clear history'}</span>
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-[#D90404]" />
        </div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center border border-dashed border-black/15 dark:border-white/15 rounded-lg">
          <Clock className="w-6 h-6 mx-auto text-[#8E8E95] mb-3" />
          <p className="text-sm font-medium text-[#111113] dark:text-white">No listening history yet</p>
          <p className="mt-1 text-xs text-[#6B6B72] dark:text-[#8E8E95]">
            Open any book and press play to start recording your progress.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-black/10 dark:divide-white/[0.08] border-t border-black/10 dark:border-white/[0.08]">
          {items.map((item) => (
            <div key={item.id} className="py-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <BookCover
                  src={item.bookCoverUrl}
                  title={item.bookTitle}
                  compact
                  showTitleOverlay={false}
                  className="w-10 h-12 rounded-[3px] shrink-0 border border-black/10 dark:border-white/10"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#111113] dark:text-white truncate">
                    {item.bookTitle}
                  </p>
                  <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] truncate tabular-nums">
                    {item.chapterTitle} · ¶{item.paragraphIndex + 1}
                    {item.durationSec > 0 && <> · {formatHumanDuration(item.durationSec)} listened</>}
                    {' '}· {formatRelativeDate(item.listenedAt)}
                  </p>
                </div>
              </div>

              <button
                onClick={() => onResumeEntry(item.bookId, item.chapterIndex, item.paragraphIndex)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-black/15 dark:border-white/15 text-[#111113] dark:text-white hover:bg-black/5 dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Resume</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
