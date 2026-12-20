import { useState } from 'react';
import {
  Search,
  Upload,
  LayoutGrid,
  List,
  Pencil,
  Trash2,
  Play,
  Loader2,
  AlertCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  formatBytes,
  formatHumanDuration,
  formatRelativeDate,
  PRESET_COVERS,
  type BookDTO,
  type BookFormat,
} from '../shared/types.ts';
import { BookCover } from './BookCover.tsx';
import { useAudioPlayer } from '../context/AudioPlayerContext.tsx';

interface LibraryViewProps {
  books: BookDTO[];
  loading: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  formatFilter: 'all' | BookFormat;
  onFormatFilterChange: (fmt: 'all' | BookFormat) => void;
  onUploadClick: () => void;
  onOpenBook: (book: BookDTO) => void;
  onBooksChanged: () => void;
}

export function LibraryView({
  books,
  loading,
  searchQuery,
  onSearchChange,
  formatFilter,
  onFormatFilterChange,
  onUploadClick,
  onOpenBook,
  onBooksChanged,
}: LibraryViewProps) {
  const player = useAudioPlayer();
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [editingBook, setEditingBook] = useState<BookDTO | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editCover, setEditCover] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<BookDTO | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const startEdit = (book: BookDTO) => {
    setEditingBook(book);
    setEditTitle(book.title);
    setEditAuthor(book.author);
    setEditCover(book.coverType === 'preset' ? book.coverUrl : '');
    setActionError(null);
  };

  const handleSaveEdit = async () => {
    if (!editingBook || !editTitle.trim()) return;
    setSavingEdit(true);
    setActionError(null);
    try {
      const res = await authFetch(`/api/books/${editingBook.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle.trim(),
          author: editAuthor.trim() || 'Unknown Author',
          ...(editCover ? { coverPreset: editCover } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update document.');
      if (data.book) player.refreshActiveBookMetadata(data.book);
      setEditingBook(null);
      onBooksChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (book: BookDTO) => {
    setDeletingId(book.id);
    setActionError(null);
    try {
      const res = await authFetch(`/api/books/${book.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not delete document.');
      }
      if (player.activeBook?.id === book.id) {
        player.dismissPlayer();
      }
      setConfirmDelete(null);
      onBooksChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleRetryProcess = async (book: BookDTO, forceOcr = false) => {
    try {
      await authFetch(`/api/books/${book.id}/reprocess`, {
        method: 'POST',
        body: JSON.stringify({ forceOcr }),
      });
      onBooksChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not reprocess document.');
    }
  };

  const FORMAT_TABS: Array<{ value: 'all' | BookFormat; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'epub', label: 'EPUB' },
    { value: 'pdf', label: 'PDF' },
    { value: 'docx', label: 'DOCX' },
    { value: 'txt', label: 'TXT' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#111113] dark:text-white">
            Library
          </h1>
          <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-1 tabular-nums">
            {books.length} {books.length === 1 ? 'document' : 'documents'} stored in your account
          </p>
        </div>

        <button
          onClick={onUploadClick}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#D90404] hover:bg-[#B80303] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Upload className="w-4 h-4" />
          <span>Upload book</span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-black/10 dark:border-white/[0.08]">
        <div className="flex items-center gap-1 p-1 rounded-md bg-black/[0.04] dark:bg-white/[0.05] w-fit">
          {FORMAT_TABS.map((tab) => (
            <button
              key={tab.value}
              onClick={() => onFormatFilterChange(tab.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-[4px] transition-colors cursor-pointer whitespace-nowrap ${
                formatFilter === tab.value
                  ? 'bg-white dark:bg-[#232327] text-[#111113] dark:text-white shadow-xs'
                  : 'text-[#6B6B72] dark:text-[#8E8E95] hover:text-[#111113] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative flex-1 md:w-72">
            <Search className="w-4 h-4 text-[#6B6B72] dark:text-[#8E8E95] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search title, author, or filename…"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-md bg-white dark:bg-[#141416] border border-black/10 dark:border-white/[0.1] text-[#111113] dark:text-white placeholder:text-[#8E8E95]"
            />
          </div>

          <div className="flex items-center border border-black/10 dark:border-white/[0.1] rounded-md overflow-hidden shrink-0">
            <button
              onClick={() => setViewMode('grid')}
              className={`p-2 cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-black/10 dark:bg-white/12 text-[#111113] dark:text-white'
                  : 'text-[#6B6B72] dark:text-[#8E8E95]'
              }`}
              aria-label="Grid view"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`p-2 cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-black/10 dark:bg-white/12 text-[#111113] dark:text-white'
                  : 'text-[#6B6B72] dark:text-[#8E8E95]'
              }`}
              aria-label="List view"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {actionError && (
        <div className="px-4 py-2.5 rounded-md bg-[#D90404]/10 border border-[#D90404]/30 text-xs text-[#B80303] dark:text-[#FCA5A5]">
          {actionError}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-6 animate-pulse">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="aspect-[3/4] rounded-md bg-black/5 dark:bg-white/[0.04]" />
          ))}
        </div>
      ) : books.length === 0 ? (
        <div className="py-16 text-center border border-dashed border-black/15 dark:border-white/15 rounded-lg">
          <p className="text-sm font-medium text-[#111113] dark:text-white">
            {searchQuery || formatFilter !== 'all'
              ? 'No documents match your current filter.'
              : 'Your library is empty.'}
          </p>
          <p className="mt-1 text-xs text-[#6B6B72] dark:text-[#8E8E95]">
            {searchQuery || formatFilter !== 'all'
              ? 'Try clearing your search or switching formats.'
              : 'Upload a PDF, EPUB, DOCX, or TXT document to start reading and listening.'}
          </p>
          {!searchQuery && formatFilter === 'all' && (
            <button
              onClick={onUploadClick}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#D90404] hover:bg-[#B80303] text-white text-xs font-semibold cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload first book</span>
            </button>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6">
          {books.map((book) => {
            const isReady = book.processingStatus === 'ready';
            const isProcessing =
              book.processingStatus === 'pending' || book.processingStatus === 'processing';
            const isFailed = book.processingStatus === 'failed';

            return (
              <div key={book.id} className="group flex flex-col">
                <div
                  onClick={() => isReady && onOpenBook(book)}
                  className={`relative aspect-[3/4] rounded-md overflow-hidden border border-black/10 dark:border-white/[0.08] ${
                    isReady ? 'cursor-pointer' : ''
                  }`}
                >
                  <BookCover
                    src={book.coverUrl}
                    title={book.title}
                    author={book.author}
                    coverType={book.coverType}
                    className="w-full h-full transition-transform duration-200 group-hover:scale-[1.03]"
                  />

                  {isReady && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void player.loadAndPlayBook(book, { autoPlay: true });
                      }}
                      className="absolute bottom-3 right-3 w-10 h-10 rounded-full bg-[#D90404] text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shadow-lg cursor-pointer"
                      aria-label={`Play ${book.title}`}
                    >
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </button>
                  )}

                  {isProcessing && (
                    <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center p-4 text-center">
                      <Loader2 className="w-5 h-5 animate-spin text-[#D90404] mb-2" />
                      <p className="text-[11px] text-white font-medium">{book.processingStage}</p>
                    </div>
                  )}

                  {isFailed && (
                    <div className="absolute inset-0 bg-black/82 flex flex-col items-center justify-center p-4 text-center">
                      <AlertCircle className="w-5 h-5 text-[#D90404] mb-2" />
                      <p className="text-[11px] text-[#FCA5A5] line-clamp-3">
                        {book.processingError || 'Extraction failed.'}
                      </p>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRetryProcess(book, book.format === 'pdf');
                        }}
                        className="mt-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[11px] text-white cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>{book.format === 'pdf' ? 'Retry with OCR' : 'Retry'}</span>
                      </button>
                    </div>
                  )}

                  {isReady && book.progressPercent > 0 && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-black/45">
                      <div
                        className="h-full bg-[#D90404]"
                        style={{ width: `${Math.min(100, book.progressPercent)}%` }}
                      />
                    </div>
                  )}
                </div>

                <div className="mt-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      onClick={() => isReady && onOpenBook(book)}
                      className="text-left text-sm font-semibold text-[#111113] dark:text-white truncate block w-full hover:text-[#D90404] transition-colors cursor-pointer"
                    >
                      {book.title}
                    </button>
                    <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] truncate tabular-nums">
                      {book.format.toUpperCase()} · {formatBytes(book.fileSizeBytes)}
                      {isReady && <> · {book.totalChapters} ch</>}
                    </p>
                  </div>

                  <div className="flex items-center shrink-0">
                    <button
                      onClick={() => startEdit(book)}
                      className="p-1.5 text-[#6B6B72] hover:text-[#111113] dark:hover:text-white cursor-pointer"
                      aria-label={`Rename ${book.title}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setConfirmDelete(book)}
                      className="p-1.5 text-[#6B6B72] hover:text-[#D90404] cursor-pointer"
                      aria-label={`Delete ${book.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/[0.08] text-xs text-[#6B6B72] dark:text-[#8E8E95]">
                <th className="py-2.5 font-medium pr-4">Title</th>
                <th className="py-2.5 font-medium px-3">Format</th>
                <th className="py-2.5 font-medium px-3">Size</th>
                <th className="py-2.5 font-medium px-3 text-right">Chapters</th>
                <th className="py-2.5 font-medium px-3 text-right">Duration</th>
                <th className="py-2.5 font-medium px-3 text-right">Progress</th>
                <th className="py-2.5 font-medium px-3">Uploaded</th>
                <th className="py-2.5 font-medium pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/[0.06] text-sm">
              {books.map((book) => {
                const isReady = book.processingStatus === 'ready';
                return (
                  <tr
                    key={book.id}
                    className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="py-3 pr-4">
                      <button
                        onClick={() => isReady && onOpenBook(book)}
                        className="flex items-center gap-3 text-left cursor-pointer min-w-0 max-w-xs"
                      >
                        <BookCover
                          src={book.coverUrl}
                          title={book.title}
                          coverType={book.coverType}
                          compact
                          showTitleOverlay={false}
                          className="w-8 h-10 rounded-[2px] shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-[#111113] dark:text-white truncate">
                            {book.title}
                          </p>
                          <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] truncate">
                            {book.author}
                          </p>
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-3 text-xs font-mono uppercase text-[#6B6B72] dark:text-[#A1A1AA]">
                      {book.format}
                      {book.usedOcr ? ' · OCR' : ''}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono tabular-nums text-[#6B6B72] dark:text-[#A1A1AA]">
                      {formatBytes(book.fileSizeBytes)}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono tabular-nums text-right text-[#111113] dark:text-white">
                      {isReady ? book.totalChapters : '—'}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono tabular-nums text-right text-[#6B6B72] dark:text-[#A1A1AA]">
                      {isReady ? formatHumanDuration(book.estimatedDurationSec) : book.processingStage}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono tabular-nums text-right text-[#111113] dark:text-white">
                      {isReady ? `${Math.round(book.progressPercent)}%` : '—'}
                    </td>
                    <td className="py-3 px-3 text-xs text-[#6B6B72] dark:text-[#8E8E95] whitespace-nowrap">
                      {formatRelativeDate(book.createdAt)}
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => startEdit(book)}
                        className="p-1.5 text-[#6B6B72] hover:text-[#111113] dark:hover:text-white cursor-pointer"
                        aria-label={`Rename ${book.title}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setConfirmDelete(book)}
                        className="p-1.5 text-[#6B6B72] hover:text-[#D90404] cursor-pointer"
                        aria-label={`Delete ${book.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Rename / Metadata Edit Modal */}
      {editingBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#141416] border border-black/10 dark:border-white/10 rounded-lg shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-black/10 dark:border-white/[0.08]">
              <h3 className="text-sm font-semibold text-[#111113] dark:text-white">
                Edit document details
              </h3>
              <button
                onClick={() => setEditingBook(null)}
                className="text-[#6B6B72] hover:text-[#111113] dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] mb-1.5">
                  Title
                </label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-md bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 text-[#111113] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] mb-1.5">
                  Author
                </label>
                <input
                  type="text"
                  value={editAuthor}
                  onChange={(e) => setEditAuthor(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-md bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 text-[#111113] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] mb-2">
                  Cover style
                </label>
                <div className="grid grid-cols-3 gap-3">
                  {PRESET_COVERS.map((cover) => (
                    <button
                      key={cover}
                      type="button"
                      onClick={() => setEditCover(cover)}
                      className={`aspect-[3/4] rounded-md overflow-hidden border-2 cursor-pointer ${
                        editCover === cover ? 'border-[#D90404]' : 'border-transparent opacity-75 hover:opacity-100'
                      }`}
                    >
                      <img src={cover} alt="Cover option" className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-4 border-t border-black/10 dark:border-white/[0.08]">
              <button
                onClick={() => setEditingBook(null)}
                className="px-4 py-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleSaveEdit()}
                disabled={savingEdit || !editTitle.trim()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#D90404] hover:bg-[#B80303] rounded-md cursor-pointer disabled:opacity-50"
              >
                {savingEdit ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#141416] border border-black/10 dark:border-white/10 rounded-lg shadow-2xl p-6">
            <h3 className="text-base font-semibold text-[#111113] dark:text-white">
              Delete document?
            </h3>
            <p className="mt-2 text-xs text-[#6B6B72] dark:text-[#8E8E95] leading-relaxed">
              This permanently removes <strong className="text-[#111113] dark:text-white">{confirmDelete.title}</strong>, its extracted chapters, bookmarks, and stored file from your library.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleDelete(confirmDelete)}
                disabled={deletingId === confirmDelete.id}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#D90404] hover:bg-[#B80303] rounded-md cursor-pointer disabled:opacity-50"
              >
                {deletingId === confirmDelete.id ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
