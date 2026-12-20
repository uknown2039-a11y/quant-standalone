import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { authFetch } from '../lib/firebase.ts';
import type { BookDTO, ChapterDTO, ParagraphDTO } from '../shared/types.ts';
import { useAuth } from './AuthContext.tsx';

export type SleepTimerOption = 0 | 15 | 30 | 45 | 60 | -1; // -1 = end of chapter

interface AudioPlayerContextValue {
  activeBook: BookDTO | null;
  chapters: ChapterDTO[];
  currentChapterIndex: number;
  currentChapter: ChapterDTO | null;
  chapterParagraphs: ParagraphDTO[];
  currentParagraphIndex: number;
  currentParagraph: ParagraphDTO | null;
  isPlaying: boolean;
  isBuffering: boolean;
  playbackError: string | null;
  audioCurrentTime: number;
  audioDuration: number;
  playbackSpeed: number;
  voice: string;
  sleepTimerMinutes: SleepTimerOption;
  sleepRemainingSec: number | null;
  isExpanded: boolean;
  setIsExpanded: (val: boolean) => void;
  loadAndPlayBook: (
    book: BookDTO,
    options?: { chapterIndex?: number; paragraphIndex?: number; autoPlay?: boolean; chapters?: ChapterDTO[] },
  ) => Promise<void>;
  refreshActiveBookMetadata: (book: BookDTO, chapters?: ChapterDTO[]) => void;
  invalidateBookCache: (bookId?: number) => void;
  playParagraph: (chapterIndex: number, paragraphIndex: number) => Promise<void>;
  togglePlayPause: () => void;
  pause: () => void;
  nextParagraph: () => void;
  prevParagraph: () => void;
  nextChapter: () => void;
  prevChapter: () => void;
  skipSeconds: (delta: number) => void;
  seekTo: (timeSec: number) => void;
  setSpeed: (speed: number) => void;
  setVoice: (voice: string) => void;
  setSleepTimer: (opt: SleepTimerOption) => void;
  bookmarkCurrent: () => Promise<boolean>;
  dismissPlayer: () => void;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | null>(null);
const MAX_BLOB_CACHE = 8;

export function AudioPlayerProvider({ children }: { children: React.ReactNode }) {
  const { profile, updatePreferences } = useAuth();
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [activeBook, setActiveBook] = useState<BookDTO | null>(null);
  const [chapters, setChapters] = useState<ChapterDTO[]>([]);
  const [currentChapterIndex, setCurrentChapterIndex] = useState(0);
  const [chapterParagraphs, setChapterParagraphs] = useState<ParagraphDTO[]>([]);
  const [currentParagraphIndex, setCurrentParagraphIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [playbackSpeed, setPlaybackSpeedState] = useState(1);
  const [voice, setVoiceState] = useState('Kore');
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<SleepTimerOption>(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  // Refs for fresh state inside DOM / MediaSession callbacks
  const activeBookRef = useRef<BookDTO | null>(null);
  const chaptersRef = useRef<ChapterDTO[]>([]);
  const chapterIndexRef = useRef(0);
  const paragraphsRef = useRef<ParagraphDTO[]>([]);
  const paragraphIndexRef = useRef(0);
  const speedRef = useRef(1);
  const voiceRef = useRef('Kore');
  const continuousRef = useRef(true);
  const sleepTimerRef = useRef<SleepTimerOption>(0);
  const retryCountRef = useRef(0);
  const listenedAccumRef = useRef(0);
  const lastProgressSaveRef = useRef(0);
  const pendingResumeTimeRef = useRef(0);
  const autoPlayRef = useRef(false);
  const isTransitioningRef = useRef(false);
  const playRequestIdRef = useRef(0);

  const chapterCacheRef = useRef<Map<string, ParagraphDTO[]>>(new Map());
  // In-memory Blob URL cache for 0ms gapless transitions across paragraphs & chapters
  const blobUrlCacheRef = useRef<Map<string, string>>(new Map());
  const blobInflightRef = useRef<Map<string, Promise<string>>>(new Map());

  useEffect(() => {
    if (profile) {
      setPlaybackSpeedState(profile.preferredSpeed || 1);
      speedRef.current = profile.preferredSpeed || 1;
      setVoiceState(profile.preferredVoice || 'Kore');
      voiceRef.current = profile.preferredVoice || 'Kore';
      continuousRef.current = profile.continuousPlayback ?? true;
    }
  }, [profile]);

  useEffect(() => { activeBookRef.current = activeBook; }, [activeBook]);
  useEffect(() => { chaptersRef.current = chapters; }, [chapters]);
  useEffect(() => { chapterIndexRef.current = currentChapterIndex; }, [currentChapterIndex]);
  useEffect(() => { paragraphsRef.current = chapterParagraphs; }, [chapterParagraphs]);
  useEffect(() => { paragraphIndexRef.current = currentParagraphIndex; }, [currentParagraphIndex]);
  useEffect(() => { sleepTimerRef.current = sleepTimerMinutes; }, [sleepTimerMinutes]);

  const clearBlobCache = useCallback(() => {
    for (const url of blobUrlCacheRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    blobUrlCacheRef.current.clear();
    blobInflightRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      clearBlobCache();
    };
  }, [clearBlobCache]);

  const computeProgressPercent = useCallback(
    (book: BookDTO | null, paras: ParagraphDTO[], pIdx: number, chIdx: number): number => {
      if (!book) return 0;
      const para = paras[pIdx];
      if (para && book.totalParagraphs > 0) {
        return Math.min(100, Number((((para.globalIndex + 1) / book.totalParagraphs) * 100).toFixed(2)));
      }
      if (book.totalChapters > 0) {
        return Math.min(100, Number((((chIdx + 1) / book.totalChapters) * 100).toFixed(2)));
      }
      return 0;
    },
    [],
  );

  const persistProgress = useCallback(
    async (force = false) => {
      const book = activeBookRef.current;
      if (!book) return;
      const now = Date.now();
      if (!force && now - lastProgressSaveRef.current < 4500) return;
      lastProgressSaveRef.current = now;

      const chIdx = chapterIndexRef.current;
      const pIdx = paragraphIndexRef.current;
      const paras = paragraphsRef.current;
      const ch = chaptersRef.current[chIdx];
      const audio = audioRef.current;
      const timeSec = audio ? audio.currentTime || 0 : 0;
      const pct = computeProgressPercent(book, paras, pIdx, chIdx);
      const deltaSec = Math.round(listenedAccumRef.current);
      listenedAccumRef.current = 0;

      try {
        await authFetch(`/api/books/${book.id}/progress`, {
          method: 'PUT',
          body: JSON.stringify({
            chapterIndex: chIdx,
            paragraphIndex: pIdx,
            audioTimeSec: Number(timeSec.toFixed(2)),
            progressPercent: pct,
            chapterTitle: ch?.title,
            deltaListeningSec: deltaSec,
          }),
        });
      } catch (err) {
        listenedAccumRef.current += deltaSec;
        console.warn('Progress save deferred:', err);
      }
    },
    [computeProgressPercent],
  );

  const fetchChapterParagraphs = useCallback(
    async (bookId: number, chIdx: number, forceRefresh = false): Promise<ParagraphDTO[]> => {
      const key = `${bookId}:${chIdx}`;
      if (!forceRefresh) {
        const cached = chapterCacheRef.current.get(key);
        if (cached) return cached;
      } else {
        chapterCacheRef.current.delete(key);
      }

      const res = await authFetch(`/api/books/${bookId}/chapters/${chIdx}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not load chapter text.');
      }
      const data = await res.json();
      const paras: ParagraphDTO[] = data.paragraphs ?? [];
      chapterCacheRef.current.set(key, paras);
      return paras;
    },
    [],
  );

  const buildServerAudioUrl = useCallback((para: ParagraphDTO, selectedVoice: string) => {
    return `/api/tts/audio/${para.id}?voice=${encodeURIComponent(selectedVoice)}&t=${encodeURIComponent(para.audioToken)}`;
  }, []);

  /**
   * Fetches and caches a paragraph's WAV into a local Blob URL so transitions
   * between paragraphs and across chapters happen in 0ms without dropping OS audio focus.
   */
  const ensureBlobAudioUrl = useCallback(
    async (para: ParagraphDTO, selectedVoice: string): Promise<string> => {
      const key = `${para.id}:${selectedVoice}`;
      const existing = blobUrlCacheRef.current.get(key);
      if (existing) {
        // Refresh LRU order
        blobUrlCacheRef.current.delete(key);
        blobUrlCacheRef.current.set(key, existing);
        return existing;
      }

      const inflight = blobInflightRef.current.get(key);
      if (inflight) return inflight;

      const serverUrl = buildServerAudioUrl(para, selectedVoice);
      const promise = (async () => {
        let lastErr: unknown;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const res = await fetch(serverUrl);
            if (!res.ok) {
              const errBody = await res.json().catch(() => ({}));
              const error = new Error(errBody.error || `Audio request failed (${res.status})`) as Error & {
                status?: number;
              };
              error.status = res.status;
              throw error;
            }
            const blob = await res.blob();
            if (blob.size < 44) {
              throw new Error('Received empty audio stream.');
            }
            const blobUrl = URL.createObjectURL(blob);
            // Evict oldest entry beyond cache cap (skip currently playing src)
            while (blobUrlCacheRef.current.size >= MAX_BLOB_CACHE) {
              const firstKey = blobUrlCacheRef.current.keys().next().value;
              if (!firstKey) break;
              const oldUrl = blobUrlCacheRef.current.get(firstKey);
              if (oldUrl && audioRef.current?.src === oldUrl) break;
              if (oldUrl) URL.revokeObjectURL(oldUrl);
              blobUrlCacheRef.current.delete(firstKey);
            }
            blobUrlCacheRef.current.set(key, blobUrl);
            return blobUrl;
          } catch (err) {
            lastErr = err;
            const status = (err as { status?: number })?.status;
            // Don't retry permanent client errors (e.g. deleted paragraph ID or invalid token)
            if (status === 404 || status === 401 || status === 403) {
              break;
            }
            if (attempt < 3) {
              await new Promise((r) => setTimeout(r, 700 * attempt));
            }
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('Audio stream unavailable.');
      })();

      blobInflightRef.current.set(key, promise);
      try {
        return await promise;
      } finally {
        blobInflightRef.current.delete(key);
      }
    },
    [buildServerAudioUrl],
  );

  /**
   * Lookahead prefetch across BOTH current chapter AND next chapter boundaries
   * so continuous playback never stalls at the end of a chapter.
   */
  const prefetchAhead = useCallback(
    async (book: BookDTO, chIdx: number, pIdx: number, activeVoice: string) => {
      const currentParas = paragraphsRef.current;
      const targets: ParagraphDTO[] = [];

      // Next 2 paragraphs in current chapter
      for (let i = 1; i <= 2; i++) {
        const p = currentParas[pIdx + i];
        if (p) targets.push(p);
      }

      // If near end of chapter, also prefetch start of next chapter!
      if (targets.length < 2 && chIdx + 1 < chaptersRef.current.length && continuousRef.current) {
        try {
          const nextChParas = await fetchChapterParagraphs(book.id, chIdx + 1);
          const needed = 2 - targets.length;
          for (let i = 0; i < needed && i < nextChParas.length; i++) {
            targets.push(nextChParas[i]);
          }
        } catch {
          // ignore chapter prefetch failure
        }
      }

      // Warm client Blob cache sequentially so Gemini TTS isn't flooded simultaneously
      for (const target of targets) {
        try {
          await ensureBlobAudioUrl(target, activeVoice);
        } catch {
          // silent background prefetch retry happens on demand
        }
      }
    },
    [ensureBlobAudioUrl, fetchChapterParagraphs],
  );

  const updateMediaSession = useCallback(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const book = activeBookRef.current;
    const ch = chaptersRef.current[chapterIndexRef.current];
    if (!book) {
      navigator.mediaSession.metadata = null;
      return;
    }

    const artworkUrl = book.coverUrl.startsWith('http')
      ? book.coverUrl
      : `${window.location.origin}${book.coverUrl}`;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: ch ? ch.title : book.title,
        artist: book.author && book.author !== 'Unknown Author' ? book.author : 'QUANT Audio',
        album: book.title,
        artwork: [
          { src: artworkUrl, sizes: '512x512', type: 'image/jpeg' },
          { src: artworkUrl, sizes: '256x256', type: 'image/jpeg' },
        ],
      });
    } catch {
      // ignore on browsers without full MediaMetadata support
    }
  }, []);

  const startAudioForParagraph = useCallback(
    async (para: ParagraphDTO, shouldPlay: boolean, startTimeSec = 0) => {
      const audio = audioRef.current;
      const book = activeBookRef.current;
      if (!audio || !book) return;

      const reqId = ++playRequestIdRef.current;
      autoPlayRef.current = shouldPlay;
      setPlaybackError(null);
      retryCountRef.current = 0;

      const cacheKey = `${para.id}:${voiceRef.current}`;
      const alreadyCachedBlob = blobUrlCacheRef.current.get(cacheKey);

      if (shouldPlay && !alreadyCachedBlob) {
        setIsBuffering(true);
      }

      try {
        const playableUrl = alreadyCachedBlob ?? (await ensureBlobAudioUrl(para, voiceRef.current));
        if (reqId !== playRequestIdRef.current) return; // superseded by newer user action

        isTransitioningRef.current = true;
        if (audio.src !== playableUrl) {
          audio.src = playableUrl;
          audio.dataset.currentKey = cacheKey;
          audio.preload = 'auto';
          pendingResumeTimeRef.current = startTimeSec;
        } else if (startTimeSec > 0) {
          try {
            audio.currentTime = startTimeSec;
          } catch {
            pendingResumeTimeRef.current = startTimeSec;
          }
        }

        audio.playbackRate = speedRef.current;
        audio.preservesPitch = true;
        updateMediaSession();

        if (shouldPlay) {
          await audio.play();
          audio.playbackRate = speedRef.current;
          isTransitioningRef.current = false;
          setIsPlaying(true);
          setIsBuffering(false);
          void prefetchAhead(book, chapterIndexRef.current, paragraphIndexRef.current, voiceRef.current);
        } else {
          isTransitioningRef.current = false;
          setIsBuffering(false);
        }
      } catch (err) {
        isTransitioningRef.current = false;
        if (reqId !== playRequestIdRef.current) return;

        // Auto-recover if the cached paragraph ID was replaced (e.g. after AI formatting/reprocessing)
        const status = (err as { status?: number })?.status;
        if (status === 404 || (err instanceof Error && /paragraph not found/i.test(err.message))) {
          try {
            const chIdx = chapterIndexRef.current;
            const freshParas = await fetchChapterParagraphs(book.id, chIdx, true);
            if (reqId !== playRequestIdRef.current) return;
            if (freshParas.length > 0) {
              const clampedIdx = Math.max(0, Math.min(paragraphIndexRef.current, freshParas.length - 1));
              const freshPara = freshParas[clampedIdx];
              if (freshPara.id !== para.id) {
                clearBlobCache();
                setChapterParagraphs(freshParas);
                paragraphsRef.current = freshParas;
                setCurrentParagraphIndex(clampedIdx);
                paragraphIndexRef.current = clampedIdx;
                const retryUrl = await ensureBlobAudioUrl(freshPara, voiceRef.current);
                if (reqId !== playRequestIdRef.current) return;
                audio.src = retryUrl;
                audio.dataset.currentKey = `${freshPara.id}:${voiceRef.current}`;
                audio.preload = 'auto';
                audio.playbackRate = speedRef.current;
                audio.preservesPitch = true;
                updateMediaSession();
                if (shouldPlay) {
                  await audio.play();
                  audio.playbackRate = speedRef.current;
                  setIsPlaying(true);
                  void prefetchAhead(book, chIdx, clampedIdx, voiceRef.current);
                }
                setIsBuffering(false);
                setPlaybackError(null);
                return;
              }
            }
          } catch {
            // Fall through to normal error reporting below
          }
        }

        setIsBuffering(false);
        if (err instanceof Error && err.name === 'AbortError') return;
        setIsPlaying(false);
        setPlaybackError(
          err instanceof Error
            ? err.message
            : 'Audio paused unexpectedly. Tap play to resume.',
        );
      }
    },
    [clearBlobCache, ensureBlobAudioUrl, fetchChapterParagraphs, prefetchAhead, updateMediaSession],
  );

  const loadAndPlayBook = useCallback(
    async (
      book: BookDTO,
      options: {
        chapterIndex?: number;
        paragraphIndex?: number;
        autoPlay?: boolean;
        chapters?: ChapterDTO[];
      } = {},
    ) => {
      const isDifferentBook = activeBookRef.current?.id !== book.id;
      const isBookUpdated =
        !isDifferentBook &&
        Boolean(activeBookRef.current?.updatedAt && book.updatedAt !== activeBookRef.current.updatedAt);
      if (isDifferentBook || isBookUpdated) {
        chapterCacheRef.current.clear();
        clearBlobCache();
      }

      setActiveBook(book);
      activeBookRef.current = book;
      setPlaybackError(null);

      let bookChapters = options.chapters ?? (isDifferentBook ? [] : chaptersRef.current);
      if (bookChapters.length === 0) {
        const res = await authFetch(`/api/books/${book.id}`);
        if (!res.ok) throw new Error('Unable to load book chapters.');
        const data = await res.json();
        bookChapters = data.chapters ?? [];
      }
      setChapters(bookChapters);
      chaptersRef.current = bookChapters;

      if (bookChapters.length === 0) {
        setChapterParagraphs([]);
        setPlaybackError('This document has no extracted chapters yet.');
        return;
      }

      const targetChIdx = Math.max(
        0,
        Math.min(options.chapterIndex ?? book.lastChapterIndex ?? 0, bookChapters.length - 1),
      );
      const paras = await fetchChapterParagraphs(book.id, targetChIdx);
      const targetPIdx = Math.max(
        0,
        Math.min(options.paragraphIndex ?? book.lastParagraphIndex ?? 0, Math.max(0, paras.length - 1)),
      );

      setCurrentChapterIndex(targetChIdx);
      chapterIndexRef.current = targetChIdx;
      setChapterParagraphs(paras);
      paragraphsRef.current = paras;
      setCurrentParagraphIndex(targetPIdx);
      paragraphIndexRef.current = targetPIdx;

      const resumeTime =
        options.chapterIndex === undefined && options.paragraphIndex === undefined
          ? book.lastAudioTimeSec || 0
          : 0;

      if (paras[targetPIdx]) {
        await startAudioForParagraph(paras[targetPIdx], Boolean(options.autoPlay), resumeTime);
      }
      void persistProgress(true);
    },
    [clearBlobCache, fetchChapterParagraphs, persistProgress, startAudioForParagraph],
  );

  const refreshActiveBookMetadata = useCallback((book: BookDTO, newChapters?: ChapterDTO[]) => {
    if (activeBookRef.current?.id === book.id) {
      setActiveBook(book);
      if (newChapters) {
        setChapters(newChapters);
        chapterCacheRef.current.clear();
        clearBlobCache();
      }
    }
  }, [clearBlobCache]);

  const invalidateBookCache = useCallback(
    (bookId?: number) => {
      if (bookId === undefined) {
        chapterCacheRef.current.clear();
        clearBlobCache();
        return;
      }
      for (const key of Array.from(chapterCacheRef.current.keys())) {
        if (key.startsWith(`${bookId}:`)) {
          chapterCacheRef.current.delete(key);
        }
      }
      if (activeBookRef.current?.id === bookId) {
        clearBlobCache();
        const audio = audioRef.current;
        if (audio) {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        }
        setIsPlaying(false);
        setPlaybackError(null);
      }
    },
    [clearBlobCache],
  );

  const playParagraph = useCallback(
    async (chIdx: number, pIdx: number) => {
      const book = activeBookRef.current;
      if (!book) return;
      const chList = chaptersRef.current;
      if (chIdx < 0 || chIdx >= chList.length) return;

      let paras = paragraphsRef.current;
      if (chIdx !== chapterIndexRef.current || paras.length === 0) {
        paras = await fetchChapterParagraphs(book.id, chIdx);
        setCurrentChapterIndex(chIdx);
        chapterIndexRef.current = chIdx;
        setChapterParagraphs(paras);
        paragraphsRef.current = paras;
      }

      const clampedPIdx = Math.max(0, Math.min(pIdx, Math.max(0, paras.length - 1)));
      setCurrentParagraphIndex(clampedPIdx);
      paragraphIndexRef.current = clampedPIdx;
      setAudioCurrentTime(0);

      if (paras[clampedPIdx]) {
        await startAudioForParagraph(paras[clampedPIdx], true, 0);
        void persistProgress(true);
      }
    },
    [fetchChapterParagraphs, persistProgress, startAudioForParagraph],
  );

  const pause = useCallback(() => {
    playRequestIdRef.current += 1;
    autoPlayRef.current = false;
    isTransitioningRef.current = false;
    const audio = audioRef.current;
    if (audio) audio.pause();
    setIsPlaying(false);
    setIsBuffering(false);
    void persistProgress(true);
  }, [persistProgress]);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    const paras = paragraphsRef.current;
    const para = paras[paragraphIndexRef.current];
    if (!audio || !para) return;

    if (!audio.paused) {
      pause();
      return;
    }

    autoPlayRef.current = true;
    if (!audio.src || !audio.dataset.currentKey) {
      void startAudioForParagraph(para, true, pendingResumeTimeRef.current || 0);
      return;
    }

    setPlaybackError(null);
    audio.playbackRate = speedRef.current;
    audio.preservesPitch = true;
    audio
      .play()
      .then(() => {
        setIsPlaying(true);
        const book = activeBookRef.current;
        if (book) {
          void prefetchAhead(book, chapterIndexRef.current, paragraphIndexRef.current, voiceRef.current);
        }
      })
      .catch(() => {
        // Retry loading fresh blob URL
        void startAudioForParagraph(para, true, audio.currentTime || 0);
      });
  }, [pause, prefetchAhead, startAudioForParagraph]);

  const nextParagraph = useCallback(() => {
    const paras = paragraphsRef.current;
    const pIdx = paragraphIndexRef.current;
    const chIdx = chapterIndexRef.current;
    if (pIdx + 1 < paras.length) {
      void playParagraph(chIdx, pIdx + 1);
    } else if (chIdx + 1 < chaptersRef.current.length) {
      void playParagraph(chIdx + 1, 0);
    }
  }, [playParagraph]);

  const prevParagraph = useCallback(() => {
    const pIdx = paragraphIndexRef.current;
    const chIdx = chapterIndexRef.current;
    const audio = audioRef.current;
    if (audio && audio.currentTime > 4) {
      audio.currentTime = 0;
      return;
    }
    if (pIdx > 0) {
      void playParagraph(chIdx, pIdx - 1);
    } else if (chIdx > 0) {
      const book = activeBookRef.current;
      if (book) {
        void fetchChapterParagraphs(book.id, chIdx - 1).then((prevParas) => {
          void playParagraph(chIdx - 1, Math.max(0, prevParas.length - 1));
        });
      }
    }
  }, [fetchChapterParagraphs, playParagraph]);

  const nextChapter = useCallback(() => {
    const chIdx = chapterIndexRef.current;
    if (chIdx + 1 < chaptersRef.current.length) {
      void playParagraph(chIdx + 1, 0);
    }
  }, [playParagraph]);

  const prevChapter = useCallback(() => {
    const chIdx = chapterIndexRef.current;
    if (chIdx > 0) {
      void playParagraph(chIdx - 1, 0);
    } else {
      void playParagraph(0, 0);
    }
  }, [playParagraph]);

  const skipSeconds = useCallback((delta: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
  }, []);

  const seekTo = useCallback((timeSec: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration, timeSec));
    setAudioCurrentTime(audio.currentTime);
  }, []);

  const setSpeed = useCallback(
    (rawSpeed: number) => {
      const clamped = Math.max(0.5, Math.min(3.0, Number(rawSpeed.toFixed(2))));
      setPlaybackSpeedState(clamped);
      speedRef.current = clamped;
      const audio = audioRef.current;
      if (audio) {
        audio.playbackRate = clamped;
        audio.preservesPitch = true;
      }
      void updatePreferences({ preferredSpeed: clamped });
    },
    [updatePreferences],
  );

  const setVoice = useCallback(
    (newVoice: string) => {
      setVoiceState(newVoice);
      voiceRef.current = newVoice;
      void updatePreferences({ preferredVoice: newVoice });
      const para = paragraphsRef.current[paragraphIndexRef.current];
      const audio = audioRef.current;
      if (para && audio && activeBookRef.current) {
        const wasPlaying = !audio.paused || autoPlayRef.current;
        void startAudioForParagraph(para, wasPlaying, 0);
      }
    },
    [startAudioForParagraph, updatePreferences],
  );

  const setSleepTimer = useCallback((opt: SleepTimerOption) => {
    setSleepTimerMinutes(opt);
    if (opt > 0) {
      setSleepRemainingSec(opt * 60);
    } else {
      setSleepRemainingSec(null);
    }
  }, []);

  const bookmarkCurrent = useCallback(async (): Promise<boolean> => {
    const book = activeBookRef.current;
    const ch = chaptersRef.current[chapterIndexRef.current];
    const para = paragraphsRef.current[paragraphIndexRef.current];
    if (!book || !ch || !para) return false;

    try {
      const res = await authFetch('/api/bookmarks', {
        method: 'POST',
        body: JSON.stringify({
          bookId: book.id,
          chapterIndex: chapterIndexRef.current,
          paragraphIndex: paragraphIndexRef.current,
          chapterTitle: ch.title,
          excerpt: para.text.slice(0, 280),
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, []);

  const dismissPlayer = useCallback(() => {
    pause();
    const audio = audioRef.current;
    if (audio) {
      audio.removeAttribute('src');
      delete audio.dataset.currentKey;
      audio.load();
    }
    clearBlobCache();
    setActiveBook(null);
    setChapters([]);
    setChapterParagraphs([]);
    setAudioCurrentTime(0);
    setAudioDuration(0);
    setIsExpanded(false);
    setPlaybackError(null);
  }, [clearBlobCache, pause]);

  // Sleep timer countdown ticker
  useEffect(() => {
    if (sleepRemainingSec === null || !isPlaying) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          pause();
          setSleepTimerMinutes(0);
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepRemainingSec, isPlaying, pause]);

  // Bind persistent HTML5 <audio> events with transition protection
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let lastTick = 0;

    const syncRate = () => {
      audio.playbackRate = speedRef.current;
      audio.preservesPitch = true;
    };

    const handleLoadedMetadata = () => {
      setAudioDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      syncRate();
      if (pendingResumeTimeRef.current > 0 && pendingResumeTimeRef.current < (audio.duration || 0) - 0.5) {
        audio.currentTime = pendingResumeTimeRef.current;
        pendingResumeTimeRef.current = 0;
      }
      if ('mediaSession' in navigator && 'setPositionState' in navigator.mediaSession) {
        try {
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            navigator.mediaSession.setPositionState({
              duration: audio.duration,
              playbackRate: audio.playbackRate,
              position: Math.min(audio.currentTime, audio.duration),
            });
          }
        } catch {
          // ignore
        }
      }
    };

    const handleTimeUpdate = () => {
      const now = audio.currentTime || 0;
      setAudioCurrentTime(now);
      if (!audio.paused && lastTick > 0) {
        const diff = now - lastTick;
        if (diff > 0 && diff < 2) {
          listenedAccumRef.current += diff;
        }
      }
      lastTick = now;
      if (!audio.paused) {
        void persistProgress(false);
      }
    };

    const handlePlay = () => {
      lastTick = audio.currentTime || 0;
      syncRate();
      setIsPlaying(true);
      setIsBuffering(false);
      setPlaybackError(null);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
    };

    const handlePause = () => {
      // Do NOT report paused to OS MediaSession during automatic track swaps
      if (isTransitioningRef.current || audio.ended) return;
      setIsPlaying(false);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
    };

    const handleWaiting = () => {
      if (!audio.paused) setIsBuffering(true);
    };

    const handleCanPlay = () => {
      syncRate();
      setIsBuffering(false);
      retryCountRef.current = 0;
    };

    const handleEnded = () => {
      const paras = paragraphsRef.current;
      const pIdx = paragraphIndexRef.current;
      const chIdx = chapterIndexRef.current;
      const chList = chaptersRef.current;

      if (pIdx + 1 < paras.length) {
        isTransitioningRef.current = true;
        void playParagraph(chIdx, pIdx + 1);
      } else if (sleepTimerRef.current === -1) {
        pause();
        setSleepTimerMinutes(0);
      } else if (continuousRef.current && chIdx + 1 < chList.length) {
        isTransitioningRef.current = true;
        void playParagraph(chIdx + 1, 0);
      } else {
        autoPlayRef.current = false;
        isTransitioningRef.current = false;
        setIsPlaying(false);
        void persistProgress(true);
      }
    };

    const handleError = () => {
      if (isTransitioningRef.current) return;
      setIsBuffering(false);
      const para = paragraphsRef.current[paragraphIndexRef.current];
      if (!para || !autoPlayRef.current) return;

      if (retryCountRef.current < 3) {
        retryCountRef.current += 1;
        const delay = 800 * retryCountRef.current;
        // Evict possibly broken blob so we fetch fresh
        const key = `${para.id}:${voiceRef.current}`;
        const badUrl = blobUrlCacheRef.current.get(key);
        if (badUrl) {
          URL.revokeObjectURL(badUrl);
          blobUrlCacheRef.current.delete(key);
        }
        window.setTimeout(() => {
          if (autoPlayRef.current) {
            void startAudioForParagraph(para, true, 0);
          }
        }, delay);
        return;
      }
      setIsPlaying(false);
      setPlaybackError('Audio stream interrupted. Tap play to retry.');
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('waiting', handleWaiting);
    audio.addEventListener('canplay', handleCanPlay);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('error', handleError);

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('waiting', handleWaiting);
      audio.removeEventListener('canplay', handleCanPlay);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('error', handleError);
    };
  }, [pause, persistProgress, playParagraph, startAudioForParagraph]);

  // Media Session API handlers
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action
      }
    };

    safeSet('play', () => togglePlayPause());
    safeSet('pause', () => pause());
    safeSet('previoustrack', () => prevParagraph());
    safeSet('nexttrack', () => nextParagraph());
    safeSet('seekbackward', (details) => skipSeconds(-(details.seekOffset || 15)));
    safeSet('seekforward', (details) => skipSeconds(details.seekOffset || 15));
    safeSet('seekto', (details) => {
      if (typeof details.seekTime === 'number') seekTo(details.seekTime);
    });

    return () => {
      safeSet('play', null);
      safeSet('pause', null);
      safeSet('previoustrack', null);
      safeSet('nexttrack', null);
      safeSet('seekbackward', null);
      safeSet('seekforward', null);
      safeSet('seekto', null);
    };
  }, [nextParagraph, pause, prevParagraph, seekTo, skipSeconds, togglePlayPause]);

  // Save progress when tab goes hidden or page closes
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void persistProgress(true);
      }
    };
    const handlePageHide = () => {
      void persistProgress(true);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [persistProgress]);

  const currentChapter = chapters[currentChapterIndex] ?? null;
  const currentParagraph = chapterParagraphs[currentParagraphIndex] ?? null;

  return (
    <AudioPlayerContext.Provider
      value={{
        activeBook,
        chapters,
        currentChapterIndex,
        currentChapter,
        chapterParagraphs,
        currentParagraphIndex,
        currentParagraph,
        isPlaying,
        isBuffering,
        playbackError,
        audioCurrentTime,
        audioDuration,
        playbackSpeed,
        voice,
        sleepTimerMinutes,
        sleepRemainingSec,
        isExpanded,
        setIsExpanded,
        loadAndPlayBook,
        refreshActiveBookMetadata,
        invalidateBookCache,
        playParagraph,
        togglePlayPause,
        pause,
        nextParagraph,
        prevParagraph,
        nextChapter,
        prevChapter,
        skipSeconds,
        seekTo,
        setSpeed,
        setVoice,
        setSleepTimer,
        bookmarkCurrent,
        dismissPlayer,
      }}
    >
      {children}
      <audio ref={audioRef} playsInline className="hidden" aria-hidden="true" />
    </AudioPlayerContext.Provider>
  );
}

export function useAudioPlayer(): AudioPlayerContextValue {
  const ctx = useContext(AudioPlayerContext);
  if (!ctx) throw new Error('useAudioPlayer must be used inside AudioPlayerProvider');
  return ctx;
}
