import { useCallback, useRef, useState } from 'react';
import { Play, Pause, Trash2, Loader2, AlertCircle, RefreshCw } from 'lucide-react';
import { auth, authFetch } from '../lib/firebase.ts';
import {
  formatBytes,
  formatHumanDuration,
  type BookDTO,
} from '../shared/types.ts';
import { QuantLogo } from './QuantLogo.tsx';
import { useAudioPlayer } from '../context/AudioPlayerContext.tsx';

interface HomeViewProps {
  books: BookDTO[];
  loading: boolean;
  onOpenMenu: () => void;
  onOpenBook: (book: BookDTO) => void;
  onBooksChanged: () => void;
}

const ACCEPTED_EXT = ['.pdf', '.epub', '.txt', '.docx'];

export function DashboardView({
  books,
  loading,
  onOpenMenu,
  onOpenBook,
  onBooksChanged,
}: HomeViewProps) {
  const player = useAudioPlayer();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const uploadFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0 || uploading) return;
      setUploadError(null);

      const valid: File[] = [];
      const rejected: string[] = [];
      Array.from(fileList).forEach((f) => {
        const lower = f.name.toLowerCase();
        if (ACCEPTED_EXT.some((ext) => lower.endsWith(ext))) {
          valid.push(f);
        } else {
          rejected.push(f.name);
        }
      });

      if (rejected.length > 0 && valid.length === 0) {
        setUploadError('Supported formats: PDF, EPUB, DOCX, TXT.');
        return;
      }

      if (rejected.length > 0) {
        setUploadError(`Skipped unsupported: ${rejected.join(', ')}`);
      }

      setUploading(true);
      setUploadPercent(0);

      try {
        await auth.authStateReady();
        const user = auth.currentUser;
        if (!user) throw new Error('Please sign in to upload files.');
        const token = await user.getIdToken();

        const formData = new FormData();
        valid.slice(0, 10).forEach((file) => formData.append('files', file));

        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', '/api/books/upload');
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);

          xhr.upload.onprogress = (evt) => {
            if (evt.lengthComputable) {
              setUploadPercent(Math.round((evt.loaded / evt.total) * 100));
            }
          };

          xhr.onload = () => {
            try {
              const parsed = JSON.parse(xhr.responseText || '{}');
              if (xhr.status >= 200 && xhr.status < 300) {
                resolve();
              } else {
                reject(new Error(parsed.error || 'Upload failed.'));
              }
            } catch {
              reject(new Error('Upload failed.'));
            }
          };

          xhr.onerror = () => reject(new Error('Network error during upload.'));
          xhr.send(formData);
        });

        onBooksChanged();
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Upload failed.');
      } finally {
        setUploading(false);
        setUploadPercent(0);
      }
    },
    [uploading, onBooksChanged],
  );

  const handleDelete = async (book: BookDTO) => {
    setDeletingId(book.id);
    try {
      const res = await authFetch(`/api/books/${book.id}`, { method: 'DELETE' });
      if (res.ok) {
        if (player.activeBook?.id === book.id) {
          player.dismissPlayer();
        }
        onBooksChanged();
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleRetry = async (book: BookDTO) => {
    await authFetch(`/api/books/${book.id}/reprocess`, {
      method: 'POST',
      body: JSON.stringify({ forceOcr: book.format === 'pdf' }),
    });
    onBooksChanged();
  };

  return (
    <div
      className={`min-h-screen w-full bg-[#d60000] text-black flex flex-col ${
        player.activeBook ? 'pb-28' : 'pb-16'
      }`}
    >
      {/* Top Bar: Two-bar menu on left + Centered QUANT wordmark */}
      <header className="w-full max-w-5xl mx-auto px-6 sm:px-10 pt-10 sm:pt-14 pb-8 flex items-center justify-between gap-6 relative">
        <button
          onClick={onOpenMenu}
          aria-label="Open menu"
          className="flex flex-col justify-center gap-[7px] w-11 h-11 shrink-0 cursor-pointer hover:opacity-75 transition-opacity focus-visible:outline-black"
        >
          <span className="block w-9 h-[6px] bg-black" />
          <span className="block w-9 h-[6px] bg-black" />
        </button>

        <div className="flex-1 flex justify-center pr-11">
          <QuantLogo heightClass="h-12 sm:h-16 md:h-20" />
        </div>
      </header>

      {/* Main Centered Drop Area */}
      <main className="w-full max-w-3xl mx-auto px-6 sm:px-10 flex flex-col items-center">
        <h1 className="mt-6 sm:mt-10 font-serif text-base sm:text-xl md:text-[22px] tracking-[0.04em] uppercase text-white text-center font-normal">
          CONVERT YOUR BOOKS TO AUDIO BOOKS
        </h1>

        <div
          role="button"
          tabIndex={0}
          onClick={() => !uploading && fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void uploadFiles(e.dataTransfer.files);
          }}
          className={`mt-7 w-full max-w-[460px] h-44 sm:h-52 rounded-2xl bg-black text-white flex flex-col items-center justify-center gap-3 px-6 text-center cursor-pointer transition-transform duration-150 select-none ${
            dragging ? 'scale-[1.03] ring-4 ring-white/80' : 'hover:bg-[#0E0E10]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.epub,.txt,.docx"
            className="hidden"
            onChange={(e) => {
              void uploadFiles(e.target.files);
              e.target.value = '';
            }}
          />

          {uploading ? (
            <>
              <Loader2 className="w-6 h-6 animate-spin text-white" />
              <span className="font-serif text-lg tracking-[0.05em] uppercase tabular-nums">
                UPLOADING {uploadPercent}%
              </span>
            </>
          ) : (
            <span className="font-serif text-lg sm:text-xl tracking-[0.05em] uppercase">
              {dragging ? 'RELEASE TO UPLOAD' : 'DROP FILES HERE'}
            </span>
          )}
        </div>

        {uploadError && (
          <p className="mt-4 text-xs sm:text-sm text-white bg-black/85 px-4 py-2 rounded-lg">
            {uploadError}
          </p>
        )}

        {/* Straight, no-fluff list of uploaded books */}
        <section className="w-full max-w-2xl mt-14">
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-5 h-5 animate-spin text-black" />
            </div>
          ) : books.length === 0 ? (
            <p className="text-center font-serif text-sm text-black/70">
              No books yet.
            </p>
          ) : (
            <ul className="divide-y divide-black/30 border-t border-b border-black/30">
              {books.map((book) => {
                const isReady = book.processingStatus === 'ready';
                const isProcessing =
                  book.processingStatus === 'pending' || book.processingStatus === 'processing';
                const isFailed = book.processingStatus === 'failed';
                const isPlayingThis =
                  player.activeBook?.id === book.id && player.isPlaying;

                return (
                  <li
                    key={book.id}
                    className="py-4 flex items-center justify-between gap-4"
                  >
                    <button
                      type="button"
                      disabled={!isReady}
                      onClick={() => isReady && onOpenBook(book)}
                      className={`min-w-0 flex-1 text-left ${
                        isReady ? 'cursor-pointer group' : 'cursor-default'
                      }`}
                    >
                      <p className="text-base sm:text-lg font-semibold text-black truncate group-hover:underline underline-offset-4">
                        {book.title}
                      </p>
                      <p className="mt-0.5 text-xs text-black/80 font-mono truncate tabular-nums">
                        {book.author !== 'Unknown Author' ? `${book.author} · ` : ''}
                        {book.format.toUpperCase()} · {formatBytes(book.fileSizeBytes)}
                        {isReady && (
                          <>
                            {' '}· {book.totalChapters} {book.totalChapters === 1 ? 'ch' : 'chs'}
                            {' '}· {formatHumanDuration(book.estimatedDurationSec)}
                            {book.progressPercent > 0 && ` · ${Math.round(book.progressPercent)}%`}
                          </>
                        )}
                        {book.usedOcr && ' · OCR'}
                        {isProcessing && ` · ${book.processingStage}`}
                      </p>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      {isProcessing && (
                        <Loader2 className="w-4 h-4 animate-spin text-black" />
                      )}

                      {isFailed && (
                        <button
                          onClick={() => void handleRetry(book)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black text-white text-xs font-medium cursor-pointer hover:bg-black/85"
                          title={book.processingError || 'Retry extraction'}
                        >
                          <AlertCircle className="w-3.5 h-3.5" />
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      )}

                      {isReady && (
                        <button
                          onClick={() => {
                            if (player.activeBook?.id === book.id) {
                              player.togglePlayPause();
                            } else {
                              void player.loadAndPlayBook(book, { autoPlay: true });
                            }
                          }}
                          className="w-10 h-10 rounded-full bg-black hover:bg-black/85 text-white flex items-center justify-center cursor-pointer transition-colors"
                          aria-label={isPlayingThis ? `Pause ${book.title}` : `Play ${book.title}`}
                        >
                          {isPlayingThis ? (
                            <Pause className="w-4 h-4 fill-current" />
                          ) : (
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          )}
                        </button>
                      )}

                      <button
                        onClick={() => void handleDelete(book)}
                        disabled={deletingId === book.id}
                        className="p-2 text-black/70 hover:text-black cursor-pointer disabled:opacity-40"
                        aria-label={`Delete ${book.title}`}
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
