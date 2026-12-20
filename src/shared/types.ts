export type BookFormat = 'pdf' | 'epub' | 'txt' | 'docx';
export type ProcessingStatus = 'pending' | 'processing' | 'ready' | 'failed';
export type ReadingTheme = 'dark' | 'light';
export type ReadingWidth = 'narrow' | 'normal' | 'wide';

export const PLAYBACK_SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

export interface VoiceOption {
  id: string;
  name: string;
  style: string;
  description: string;
}

export const TTS_VOICES: VoiceOption[] = [
  { id: 'Kore', name: 'Kore', style: 'Warm · Clear', description: 'Balanced editorial narrator' },
  { id: 'Charon', name: 'Charon', style: 'Deep · Steady', description: 'Measured documentary tone' },
  { id: 'Puck', name: 'Puck', style: 'Crisp · Lively', description: 'Engaging conversational pace' },
  { id: 'Fenrir', name: 'Fenrir', style: 'Rich · Authoritative', description: 'Strong non-fiction delivery' },
  { id: 'Zephyr', name: 'Zephyr', style: 'Light · Smooth', description: 'Calm late-night listening' },
];

export const PRESET_COVERS = [
  '/src/assets/images/cover_editorial_red_1797693182476.jpg',
  '/src/assets/images/cover_editorial_slate_1797693183067.jpg',
  '/src/assets/images/cover_editorial_ivory_1797693181238.jpg',
] as const;

export interface UserPreferences {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  preferredVoice: string;
  preferredSpeed: number;
  readingTheme: ReadingTheme;
  readingFontSize: number;
  readingWidth: ReadingWidth;
  autoScroll: boolean;
  continuousPlayback: boolean;
}

export interface BookDTO {
  id: number;
  title: string;
  author: string;
  format: BookFormat;
  originalFilename: string;
  fileSizeBytes: number;
  coverUrl: string;
  coverType: 'embedded' | 'preset';
  processingStatus: ProcessingStatus;
  processingStage: string;
  processingError: string | null;
  usedOcr: boolean;
  totalChapters: number;
  totalParagraphs: number;
  totalWords: number;
  estimatedDurationSec: number;
  lastChapterIndex: number;
  lastParagraphIndex: number;
  lastAudioTimeSec: number;
  progressPercent: number;
  lastOpenedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChapterDTO {
  id: number;
  bookId: number;
  chapterIndex: number;
  title: string;
  wordCount: number;
  paragraphCount: number;
  estimatedDurationSec: number;
}

export interface ParagraphDTO {
  id: number;
  bookId: number;
  chapterId: number;
  chapterIndex: number;
  paragraphIndex: number;
  globalIndex: number;
  kind: 'heading' | 'subheading' | 'paragraph';
  text: string;
  wordCount: number;
  audioToken: string;
}

export interface BookmarkDTO {
  id: number;
  bookId: number;
  bookTitle?: string;
  bookCoverUrl?: string;
  chapterIndex: number;
  paragraphIndex: number;
  chapterTitle: string;
  excerpt: string;
  note: string;
  createdAt: string;
}

export interface ListeningHistoryDTO {
  id: number;
  bookId: number;
  bookTitle: string;
  bookAuthor: string;
  bookCoverUrl: string;
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  durationSec: number;
  listenedAt: string;
}

export interface DashboardStats {
  totalBooks: number;
  readyBooks: number;
  completedBooks: number;
  totalListeningSec: number;
  totalBookmarks: number;
  averageProgress: number;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatHumanDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  if (mins > 0) return `${mins}m`;
  return safe > 0 ? `${safe}s` : '0m';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRelativeDate(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
