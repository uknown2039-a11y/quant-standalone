import React, { useCallback, useRef, useState } from 'react';
import { Upload, X, FileText, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { auth } from '../lib/firebase.ts';
import { formatBytes, type BookDTO } from '../shared/types.ts';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (books: BookDTO[]) => void;
}

const ACCEPTED_EXT = ['.pdf', '.epub', '.txt', '.docx'];

export function UploadModal({ open, onClose, onUploaded }: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [doneCount, setDoneCount] = useState(0);

  const addFiles = useCallback((fileList: FileList | null) => {
    if (!fileList) return;
    setError(null);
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

    if (rejected.length > 0) {
      setError(`Unsupported file skipped: ${rejected.join(', ')}. Allowed: PDF, EPUB, TXT, DOCX.`);
    }
    if (valid.length > 0) {
      setSelectedFiles((prev) => {
        const merged = [...prev];
        for (const f of valid) {
          if (!merged.some((m) => m.name === f.name && m.size === f.size)) {
            merged.push(f);
          }
        }
        return merged.slice(0, 10);
      });
    }
  }, []);

  const handleUpload = async () => {
    if (selectedFiles.length === 0 || uploading) return;
    setUploading(true);
    setUploadPercent(0);
    setError(null);
    setDoneCount(0);

    try {
      await auth.authStateReady();
      const user = auth.currentUser;
      if (!user) throw new Error('Please sign in to upload books.');
      const token = await user.getIdToken();

      const formData = new FormData();
      selectedFiles.forEach((file) => formData.append('files', file));

      const uploadedBooks = await new Promise<BookDTO[]>((resolve, reject) => {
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
              resolve(parsed.books ?? []);
            } else {
              reject(new Error(parsed.error || 'Upload failed.'));
            }
          } catch {
            reject(new Error('Invalid server response during upload.'));
          }
        };

        xhr.onerror = () => reject(new Error('Network error during upload. Please try again.'));
        xhr.send(formData);
      });

      setDoneCount(uploadedBooks.length);
      onUploaded(uploadedBooks);
      setTimeout(() => {
        setSelectedFiles([]);
        setUploadPercent(0);
        setDoneCount(0);
        setUploading(false);
        onClose();
      }, 650);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
      setUploading(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="w-full max-w-xl bg-white dark:bg-[#141416] border border-black/10 dark:border-white/[0.1] rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-black/10 dark:border-white/[0.08]">
          <div>
            <h2 id="upload-modal-title" className="text-base font-semibold text-[#111113] dark:text-white">
              Upload books or documents
            </h2>
            <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-0.5">
              PDF (with OCR support), EPUB, DOCX, or TXT · up to 50 MB each
            </p>
          </div>
          <button
            onClick={() => {
              if (!uploading) onClose();
            }}
            className="p-2 rounded-md text-[#6B6B72] hover:text-[#111113] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            aria-label="Close upload dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          {/* Drag and drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFiles(e.dataTransfer.files);
            }}
            onClick={() => !uploading && inputRef.current?.click()}
            className={`border border-dashed rounded-lg px-6 py-10 text-center transition-colors cursor-pointer ${
              dragging
                ? 'border-[#D90404] bg-[#D90404]/10'
                : 'border-black/20 dark:border-white/20 hover:border-[#D90404]/70 bg-black/[0.02] dark:bg-white/[0.02]'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".pdf,.epub,.txt,.docx"
              className="hidden"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Upload className="w-7 h-7 mx-auto text-[#D90404] mb-3" />
            <p className="text-sm font-medium text-[#111113] dark:text-white">
              Drop files here, or click to browse
            </p>
            <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-1">
              Select up to 10 documents at once. Chapters are extracted automatically on the server.
            </p>
          </div>

          {error && (
            <div className="mt-4 flex items-start gap-2.5 px-3.5 py-2.5 rounded-md bg-[#D90404]/10 border border-[#D90404]/25 text-xs text-[#B80303] dark:text-[#FCA5A5]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {selectedFiles.length > 0 && (
            <div className="mt-4 max-h-48 overflow-y-auto quant-scroll divide-y divide-black/5 dark:divide-white/[0.06] border border-black/10 dark:border-white/[0.08] rounded-md">
              {selectedFiles.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}`}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-[#D90404] shrink-0" />
                    <span className="truncate text-[#111113] dark:text-white text-xs font-medium">
                      {file.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[11px] text-[#6B6B72] dark:text-[#8E8E95] tabular-nums">
                      {formatBytes(file.size)}
                    </span>
                    {!uploading && (
                      <button
                        onClick={() =>
                          setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[#6B6B72] hover:text-[#D90404] cursor-pointer"
                        aria-label={`Remove ${file.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {uploading && (
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="text-[#111113] dark:text-white font-medium inline-flex items-center gap-2">
                  {doneCount > 0 ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      Uploaded {doneCount} file{doneCount === 1 ? '' : 's'} — extracting chapters…
                    </>
                  ) : (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D90404]" />
                      Uploading to library…
                    </>
                  )}
                </span>
                <span className="font-mono tabular-nums text-[#6B6B72] dark:text-[#8E8E95]">
                  {uploadPercent}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-[#D90404] transition-all duration-150"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-black/10 dark:border-white/[0.08]">
          <button
            onClick={() => !uploading && onClose()}
            disabled={uploading}
            className="px-4 py-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white rounded-md cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={() => void handleUpload()}
            disabled={selectedFiles.length === 0 || uploading}
            className="px-5 py-2 text-xs font-semibold text-white bg-[#D90404] hover:bg-[#B80303] rounded-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {uploading
              ? 'Uploading…'
              : `Upload ${selectedFiles.length > 0 ? `${selectedFiles.length} file${selectedFiles.length > 1 ? 's' : ''}` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}
