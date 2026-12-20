import { useEffect, useState } from 'react';
import { X, Plus, Trash2, RefreshCw, ScanText, Wand2 } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { BookDTO, ChapterDTO } from '../shared/types.ts';

interface ChapterOrganizerModalProps {
  open: boolean;
  book: BookDTO;
  chapters: ChapterDTO[];
  onClose: () => void;
  onSaved: (chapters: ChapterDTO[]) => void;
  onReprocess: (forceOcr: boolean) => Promise<void>;
  onFormatAi: () => Promise<void>;
}

interface EditableChapter {
  title: string;
  startGlobalIndex: number;
}

export function ChapterOrganizerModal({
  open,
  book,
  chapters,
  onClose,
  onSaved,
  onReprocess,
  onFormatAi,
}: ChapterOrganizerModalProps) {
  const [items, setItems] = useState<EditableChapter[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let running = 0;
    const initial: EditableChapter[] = chapters.map((ch, idx) => {
      const entry = {
        title: ch.title,
        startGlobalIndex: idx === 0 ? 0 : running,
      };
      running += ch.paragraphCount;
      return entry;
    });
    if (initial.length === 0) {
      initial.push({ title: 'Chapter 1', startGlobalIndex: 0 });
    }
    setItems(initial);
    setError(null);
  }, [open, chapters]);

  if (!open) return null;

  const maxParagraphIdx = Math.max(0, book.totalParagraphs - 1);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const cleaned = items
        .map((it, idx) => ({
          title: it.title.trim() || `Chapter ${idx + 1}`,
          startGlobalIndex:
            idx === 0 ? 0 : Math.max(1, Math.min(maxParagraphIdx, Math.round(it.startGlobalIndex))),
        }))
        .sort((a, b) => a.startGlobalIndex - b.startGlobalIndex);

      const res = await authFetch(`/api/books/${book.id}/chapters/reorganize`, {
        method: 'PUT',
        body: JSON.stringify({ chapters: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update chapters.');
      onSaved(data.chapters ?? []);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save chapter structure.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#141416] border border-black/10 dark:border-white/[0.1] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-black/10 dark:border-white/[0.08]">
          <div>
            <h2 className="text-base font-semibold text-[#111113] dark:text-white">
              Organize chapters
            </h2>
            <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-0.5 tabular-nums">
              {book.totalParagraphs} extracted paragraphs · Rename, merge, or split at any paragraph index
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-md text-[#6B6B72] hover:text-[#111113] dark:hover:text-white cursor-pointer"
            aria-label="Close chapter organizer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto quant-scroll space-y-3 flex-1">
          {error && (
            <div className="px-3.5 py-2.5 rounded-md bg-[#D90404]/10 border border-[#D90404]/30 text-xs text-[#B80303] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          {items.map((item, idx) => (
            <div
              key={idx}
              className="flex items-center gap-3 pb-3 border-b border-black/5 dark:border-white/[0.06] last:border-b-0"
            >
              <span className="font-mono text-xs text-[#6B6B72] dark:text-[#8E8E95] w-6 text-right tabular-nums shrink-0">
                {idx + 1}.
              </span>
              <input
                type="text"
                value={item.title}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, title: e.target.value } : row)),
                  )
                }
                placeholder={`Chapter ${idx + 1}`}
                className="flex-1 min-w-0 px-3 py-2 text-sm rounded-md bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 text-[#111113] dark:text-white"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <label className="text-[11px] text-[#6B6B72] dark:text-[#8E8E95]">Start #</label>
                <input
                  type="number"
                  min={0}
                  max={maxParagraphIdx}
                  disabled={idx === 0}
                  value={item.startGlobalIndex}
                  onChange={(e) =>
                    setItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, startGlobalIndex: Number(e.target.value) || 0 } : row,
                      ),
                    )
                  }
                  className="w-20 px-2.5 py-2 text-xs font-mono tabular-nums rounded-md bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 text-[#111113] dark:text-white disabled:opacity-40"
                />
              </div>
              <button
                type="button"
                disabled={items.length <= 1 || idx === 0}
                onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                className="p-2 text-[#6B6B72] hover:text-[#D90404] disabled:opacity-25 cursor-pointer disabled:cursor-not-allowed"
                title="Merge with previous chapter"
                aria-label="Merge with previous chapter"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}

          <div className="pt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const lastStart = items[items.length - 1]?.startGlobalIndex ?? 0;
                const nextStart = Math.min(maxParagraphIdx, lastStart + Math.max(1, Math.floor((maxParagraphIdx - lastStart) / 2)));
                setItems((prev) => [
                  ...prev,
                  { title: `Chapter ${prev.length + 1}`, startGlobalIndex: nextStart },
                ]);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-black/15 dark:border-white/15 text-[#111113] dark:text-white hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add chapter split
            </button>

            <button
              type="button"
              onClick={() => {
                void onFormatAi();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#d60000]/40 text-[#d60000] hover:bg-[#d60000]/10 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              Format text with AI
            </button>

            <button
              type="button"
              onClick={() => {
                void onReprocess(false);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-black/15 dark:border-white/15 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Re-detect automatically
            </button>

            {book.format === 'pdf' && (
              <button
                type="button"
                onClick={() => {
                  void onReprocess(true);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-black/15 dark:border-white/15 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer"
              >
                <ScanText className="w-3.5 h-3.5" />
                Run OCR extraction
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-black/10 dark:border-white/[0.08]">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            className="px-5 py-2 text-xs font-semibold text-white bg-[#D90404] hover:bg-[#B80303] rounded-md cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save chapter layout'}
          </button>
        </div>
      </div>
    </div>
  );
}
