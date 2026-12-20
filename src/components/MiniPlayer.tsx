import { useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  RotateCw,
  ChevronUp,
  ChevronDown,
  Bookmark,
  Moon,
  Mic,
  Gauge,
  Info,
  X,
  Loader2,
  BookOpen,
  ChevronsLeft,
  ChevronsRight,
  Check,
} from 'lucide-react';
import { useAudioPlayer, type SleepTimerOption } from '../context/AudioPlayerContext.tsx';
import {
  formatDuration,
  PLAYBACK_SPEED_PRESETS,
  TTS_VOICES,
} from '../shared/types.ts';
import { BookCover } from './BookCover.tsx';

interface MiniPlayerProps {
  onOpenReader: (bookId: number, chapterIndex?: number) => void;
}

const SLEEP_OPTIONS: Array<{ value: SleepTimerOption; label: string }> = [
  { value: 0, label: 'Off' },
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 45, label: '45 minutes' },
  { value: 60, label: '60 minutes' },
  { value: -1, label: 'End of chapter' },
];

export function MiniPlayer({ onOpenReader }: MiniPlayerProps) {
  const player = useAudioPlayer();
  const [openMenu, setOpenMenu] = useState<'speed' | 'voice' | 'sleep' | 'bg' | null>(null);
  const [bookmarkedFlash, setBookmarkedFlash] = useState(false);

  if (!player.activeBook) return null;

  const book = player.activeBook;
  const ch = player.currentChapter;
  const totalInChapter = player.chapterParagraphs.length || 1;
  const chapterProgressPct = Math.min(
    100,
    Math.round(((player.currentParagraphIndex + 1) / totalInChapter) * 100),
  );
  const audioPct =
    player.audioDuration > 0 ? Math.min(100, (player.audioCurrentTime / player.audioDuration) * 100) : 0;

  const handleBookmark = async () => {
    const ok = await player.bookmarkCurrent();
    if (ok) {
      setBookmarkedFlash(true);
      setTimeout(() => setBookmarkedFlash(false), 1800);
    }
  };

  const toggleMenu = (name: 'speed' | 'voice' | 'sleep' | 'bg') => {
    setOpenMenu((prev) => (prev === name ? null : name));
  };

  return (
    <>
      {/* Full Dedicated Audiobook Player Drawer */}
      {player.isExpanded && (
        <div
          className="fixed inset-0 z-50 bg-[#0B0B0C] text-[#F2F2F0] flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="Audiobook Player"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
            <button
              onClick={() => player.setIsExpanded(false)}
              className="inline-flex items-center gap-2 text-sm text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              <ChevronDown className="w-5 h-5" />
              <span>Minimize</span>
            </button>

            <div className="text-center min-w-0 px-4">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#8E8E95] truncate">
                {book.title}
              </p>
              <p className="text-xs text-[#F2F2F0] truncate">
                Chapter {player.currentChapterIndex + 1} of {player.chapters.length}
              </p>
            </div>

            <button
              onClick={() => {
                player.setIsExpanded(false);
                onOpenReader(book.id, player.currentChapterIndex);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA] hover:text-white cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-4 h-4" />
              <span className="hidden sm:inline">Open Reader</span>
            </button>
          </div>

          {/* Main Player Canvas */}
          <div className="flex-1 overflow-y-auto quant-scroll px-6 py-8 flex flex-col items-center justify-center max-w-2xl mx-auto w-full">
            <BookCover
              src={book.coverUrl}
              title={book.title}
              author={book.author}
              coverType={book.coverType}
              className="w-56 sm:w-64 aspect-[3/4] rounded-md shadow-2xl border border-white/10"
            />

            <div className="mt-8 text-center w-full">
              <h2 className="text-2xl font-bold tracking-tight text-white">
                {ch?.title ?? book.title}
              </h2>
              <p className="text-sm text-[#A1A1AA] mt-1">
                {book.author !== 'Unknown Author' ? book.author : book.title} · Paragraph{' '}
                <span className="font-mono tabular-nums">{player.currentParagraphIndex + 1}</span> of{' '}
                <span className="font-mono tabular-nums">{totalInChapter}</span>
              </p>
            </div>

            {player.currentParagraph && (
              <p className="mt-5 font-serif text-base leading-relaxed text-[#D4D4D8] text-center max-w-xl line-clamp-3">
                “{player.currentParagraph.text}”
              </p>
            )}

            {player.playbackError && (
              <div className="mt-4 px-4 py-2 rounded-md bg-[#D90404]/15 border border-[#D90404]/40 text-xs text-[#FCA5A5]">
                {player.playbackError}
              </div>
            )}

            {/* Audio Scrubber */}
            <div className="mt-8 w-full">
              <input
                type="range"
                min={0}
                max={Math.max(1, player.audioDuration)}
                step={0.1}
                value={Math.min(player.audioCurrentTime, Math.max(1, player.audioDuration))}
                onChange={(e) => player.seekTo(Number(e.target.value))}
                className="w-full quant-slider"
                style={{
                  background: `linear-gradient(to right, #D90404 ${audioPct}%, rgba(255,255,255,0.18) ${audioPct}%)`,
                  height: '4px',
                  borderRadius: '9999px',
                }}
                aria-label="Audio playback timeline"
              />
              <div className="flex justify-between mt-2 font-mono text-xs text-[#8E8E95] tabular-nums">
                <span>{formatDuration(player.audioCurrentTime)}</span>
                <span>Chapter {chapterProgressPct}%</span>
                <span>{formatDuration(player.audioDuration)}</span>
              </div>
            </div>

            {/* Primary Transport Controls */}
            <div className="mt-7 flex items-center justify-center gap-3 sm:gap-5">
              <button
                onClick={player.prevChapter}
                disabled={player.currentChapterIndex === 0}
                className="p-2.5 text-[#A1A1AA] hover:text-white disabled:opacity-30 cursor-pointer"
                title="Previous chapter"
                aria-label="Previous chapter"
              >
                <ChevronsLeft className="w-5 h-5" />
              </button>
              <button
                onClick={player.prevParagraph}
                className="p-2.5 text-[#D4D4D8] hover:text-white cursor-pointer"
                title="Previous paragraph"
                aria-label="Previous paragraph"
              >
                <SkipBack className="w-5 h-5" />
              </button>
              <button
                onClick={() => player.skipSeconds(-15)}
                className="p-2.5 text-[#A1A1AA] hover:text-white cursor-pointer"
                title="Back 15 seconds"
                aria-label="Back 15 seconds"
              >
                <RotateCcw className="w-5 h-5" />
              </button>
              <button
                onClick={player.togglePlayPause}
                className="w-16 h-16 rounded-full bg-[#D90404] hover:bg-[#B80303] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                aria-label={player.isPlaying ? 'Pause' : 'Play'}
              >
                {player.isBuffering ? (
                  <Loader2 className="w-6 h-6 animate-spin" />
                ) : player.isPlaying ? (
                  <Pause className="w-7 h-7 fill-current" />
                ) : (
                  <Play className="w-7 h-7 fill-current ml-0.5" />
                )}
              </button>
              <button
                onClick={() => player.skipSeconds(15)}
                className="p-2.5 text-[#A1A1AA] hover:text-white cursor-pointer"
                title="Forward 15 seconds"
                aria-label="Forward 15 seconds"
              >
                <RotateCw className="w-5 h-5" />
              </button>
              <button
                onClick={player.nextParagraph}
                className="p-2.5 text-[#D4D4D8] hover:text-white cursor-pointer"
                title="Next paragraph"
                aria-label="Next paragraph"
              >
                <SkipForward className="w-5 h-5" />
              </button>
              <button
                onClick={player.nextChapter}
                disabled={player.currentChapterIndex >= player.chapters.length - 1}
                className="p-2.5 text-[#A1A1AA] hover:text-white disabled:opacity-30 cursor-pointer"
                title="Next chapter"
                aria-label="Next chapter"
              >
                <ChevronsRight className="w-5 h-5" />
              </button>
            </div>

            {/* Speed Presets Strip */}
            <div className="mt-9 w-full">
              <div className="flex items-center justify-between text-xs text-[#8E8E95] mb-2.5">
                <span>Playback speed</span>
                <span className="font-mono text-white tabular-nums">{player.playbackSpeed}x</span>
              </div>
              <div className="flex flex-wrap gap-1.5 justify-center">
                {PLAYBACK_SPEED_PRESETS.map((spd) => (
                  <button
                    key={spd}
                    onClick={() => player.setSpeed(spd)}
                    className={`px-3 py-1.5 rounded-md text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                      Math.abs(player.playbackSpeed - spd) < 0.01
                        ? 'bg-[#D90404] text-white font-semibold'
                        : 'bg-white/[0.06] text-[#D4D4D8] hover:bg-white/[0.12]'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-3">
                <span className="font-mono text-[11px] text-[#8E8E95] tabular-nums">0.5x</span>
                <input
                  type="range"
                  min={0.5}
                  max={3}
                  step={0.05}
                  value={player.playbackSpeed}
                  onChange={(e) => player.setSpeed(Number(e.target.value))}
                  className="flex-1 quant-slider"
                  style={{
                    background: `linear-gradient(to right, #D90404 ${((player.playbackSpeed - 0.5) / 2.5) * 100}%, rgba(255,255,255,0.18) ${((player.playbackSpeed - 0.5) / 2.5) * 100}%)`,
                    height: '4px',
                    borderRadius: '9999px',
                  }}
                  aria-label="Custom playback speed"
                />
                <span className="font-mono text-[11px] text-[#8E8E95] tabular-nums">3.0x</span>
              </div>
            </div>

            {/* Secondary Controls */}
            <div className="mt-8 pt-6 border-t border-white/[0.08] w-full flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <Mic className="w-4 h-4 text-[#8E8E95]" />
                <select
                  value={player.voice}
                  onChange={(e) => player.setVoice(e.target.value)}
                  className="bg-white/[0.06] border border-white/10 rounded-md px-3 py-1.5 text-xs text-white cursor-pointer"
                  aria-label="Select voice"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id} className="bg-[#141416]">
                      {v.name} — {v.style}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <Moon className="w-4 h-4 text-[#8E8E95]" />
                <select
                  value={player.sleepTimerMinutes}
                  onChange={(e) => player.setSleepTimer(Number(e.target.value) as SleepTimerOption)}
                  className="bg-white/[0.06] border border-white/10 rounded-md px-3 py-1.5 text-xs text-white cursor-pointer"
                  aria-label="Sleep timer"
                >
                  {SLEEP_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-[#141416]">
                      {opt.label}
                    </option>
                  ))}
                </select>
                {player.sleepRemainingSec !== null && (
                  <span className="font-mono text-xs text-[#D90404] tabular-nums">
                    {formatDuration(player.sleepRemainingSec)}
                  </span>
                )}
              </div>

              <button
                onClick={() => void handleBookmark()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-white cursor-pointer"
              >
                {bookmarkedFlash ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Bookmarked</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="w-3.5 h-3.5" />
                    <span>Bookmark</span>
                  </>
                )}
              </button>
            </div>

            <p className="mt-6 text-[11px] text-[#71717A] text-center max-w-md leading-relaxed">
              Playback continues across browser tabs, other apps, and locked screens where your OS permits via Media Session controls. Closing the browser completely stops audio.
            </p>
          </div>
        </div>
      )}

      {/* Persistent Bottom Mini-Player */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#111113]/95 backdrop-blur-md border-t border-black/10 dark:border-white/[0.09]">
        {/* Subtle progress hairline across top edge */}
        <div className="h-[2px] w-full bg-black/10 dark:bg-white/10">
          <div
            className="h-full bg-[#D90404] transition-all duration-150"
            style={{ width: `${audioPct}%` }}
          />
        </div>

        {/* Popovers */}
        {openMenu && (
          <div className="absolute bottom-full right-4 mb-2 w-72 bg-white dark:bg-[#18181B] border border-black/10 dark:border-white/12 rounded-lg shadow-2xl p-4 z-50">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-[#111113] dark:text-white">
                {openMenu === 'speed' && 'Playback speed'}
                {openMenu === 'voice' && 'Narrator voice'}
                {openMenu === 'sleep' && 'Sleep timer'}
                {openMenu === 'bg' && 'Background playback'}
              </span>
              <button
                onClick={() => setOpenMenu(null)}
                className="text-[#6B6B72] hover:text-[#111113] dark:hover:text-white cursor-pointer"
                aria-label="Close popover"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {openMenu === 'speed' && (
              <div>
                <div className="grid grid-cols-3 gap-1.5">
                  {PLAYBACK_SPEED_PRESETS.map((spd) => (
                    <button
                      key={spd}
                      onClick={() => player.setSpeed(spd)}
                      className={`py-1.5 rounded-md font-mono text-xs tabular-nums cursor-pointer ${
                        Math.abs(player.playbackSpeed - spd) < 0.01
                          ? 'bg-[#D90404] text-white font-semibold'
                          : 'bg-black/[0.05] dark:bg-white/[0.06] text-[#111113] dark:text-[#D4D4D8] hover:bg-black/10 dark:hover:bg-white/12'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
                <div className="mt-3 pt-3 border-t border-black/10 dark:border-white/[0.08]">
                  <div className="flex justify-between text-[11px] text-[#6B6B72] dark:text-[#8E8E95] mb-1.5">
                    <span>Custom</span>
                    <span className="font-mono tabular-nums text-[#111113] dark:text-white">
                      {player.playbackSpeed.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={3}
                    step={0.05}
                    value={player.playbackSpeed}
                    onChange={(e) => player.setSpeed(Number(e.target.value))}
                    className="w-full quant-slider"
                    style={{
                      background: `linear-gradient(to right, #D90404 ${((player.playbackSpeed - 0.5) / 2.5) * 100}%, rgba(128,128,134,0.25) ${((player.playbackSpeed - 0.5) / 2.5) * 100}%)`,
                      height: '4px',
                      borderRadius: '9999px',
                    }}
                  />
                </div>
              </div>
            )}

            {openMenu === 'voice' && (
              <div className="space-y-1">
                {TTS_VOICES.map((v) => {
                  const active = player.voice === v.id;
                  return (
                    <button
                      key={v.id}
                      onClick={() => {
                        player.setVoice(v.id);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-left cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#D90404]/10 text-[#D90404]'
                          : 'hover:bg-black/5 dark:hover:bg-white/[0.06] text-[#111113] dark:text-white'
                      }`}
                    >
                      <div>
                        <p className="text-xs font-semibold">{v.name}</p>
                        <p className="text-[11px] text-[#6B6B72] dark:text-[#8E8E95]">{v.style}</p>
                      </div>
                      {active && <Check className="w-3.5 h-3.5" />}
                    </button>
                  );
                })}
              </div>
            )}

            {openMenu === 'sleep' && (
              <div className="space-y-1">
                {SLEEP_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => {
                      player.setSleepTimer(opt.value);
                      setOpenMenu(null);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-xs cursor-pointer ${
                      player.sleepTimerMinutes === opt.value
                        ? 'bg-[#D90404]/10 text-[#D90404] font-semibold'
                        : 'hover:bg-black/5 dark:hover:bg-white/[0.06] text-[#111113] dark:text-white'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {player.sleepTimerMinutes === opt.value && <Check className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            )}

            {openMenu === 'bg' && (
              <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                QUANT streams HTTP byte-range audio through a persistent player with Media Session lock-screen controls.
                Playback continues when switching tabs, using other apps, or locking your screen where your browser and OS allow.
                Closing the browser app completely will stop playback. Progress is saved automatically to your account.
              </p>
            )}
          </div>
        )}

        <div className="px-4 sm:px-6 h-[72px] flex items-center justify-between gap-4">
          {/* Left: book & chapter metadata */}
          <button
            onClick={() => onOpenReader(book.id, player.currentChapterIndex)}
            className="flex items-center gap-3 min-w-0 flex-1 max-w-xs text-left cursor-pointer group"
          >
            <BookCover
              src={book.coverUrl}
              title={book.title}
              coverType={book.coverType}
              compact
              showTitleOverlay={false}
              className="w-10 h-12 rounded-[3px] shrink-0 border border-black/10 dark:border-white/10"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111113] dark:text-white truncate group-hover:text-[#D90404] transition-colors">
                {book.title}
              </p>
              <p className="text-[11px] text-[#6B6B72] dark:text-[#8E8E95] truncate">
                {player.playbackError ? (
                  <span className="text-[#D90404]">{player.playbackError}</span>
                ) : (
                  <>
                    {ch?.title ?? `Chapter ${player.currentChapterIndex + 1}`}
                    <span className="hidden sm:inline">
                      {' '}· <span className="font-mono tabular-nums">{player.currentParagraphIndex + 1}/{totalInChapter}</span>
                    </span>
                  </>
                )}
              </p>
            </div>
          </button>

          {/* Center: Transport controls */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              onClick={player.prevParagraph}
              className="hidden sm:inline-flex p-2 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer"
              title="Previous paragraph"
              aria-label="Previous paragraph"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              onClick={player.togglePlayPause}
              className="w-10 h-10 rounded-full bg-[#D90404] hover:bg-[#B80303] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label={player.isPlaying ? 'Pause' : 'Play'}
            >
              {player.isBuffering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : player.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              onClick={player.nextParagraph}
              className="p-2 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer"
              title="Next paragraph"
              aria-label="Next paragraph"
            >
              <SkipForward className="w-4 h-4" />
            </button>
            <span className="hidden md:inline-block ml-1 font-mono text-[11px] text-[#6B6B72] dark:text-[#8E8E95] tabular-nums whitespace-nowrap">
              {formatDuration(player.audioCurrentTime)} / {formatDuration(player.audioDuration)}
            </span>
          </div>

          {/* Right: Speed, Voice, Sleep, Bookmark, Expand, Close */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              onClick={() => toggleMenu('speed')}
              className="px-2 py-1.5 rounded-md font-mono text-xs tabular-nums text-[#111113] dark:text-[#D4D4D8] hover:bg-black/5 dark:hover:bg-white/[0.08] cursor-pointer inline-flex items-center gap-1"
              title="Playback speed"
            >
              <Gauge className="w-3.5 h-3.5 hidden sm:inline" />
              <span>{player.playbackSpeed}x</span>
            </button>

            <button
              onClick={() => toggleMenu('voice')}
              className="hidden md:inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/[0.08] cursor-pointer"
              title="Select voice"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>{player.voice}</span>
            </button>

            <button
              onClick={() => toggleMenu('sleep')}
              className={`hidden sm:inline-flex items-center gap-1 p-2 rounded-md cursor-pointer ${
                player.sleepTimerMinutes !== 0
                  ? 'text-[#D90404]'
                  : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white'
              }`}
              title="Sleep timer"
              aria-label="Sleep timer"
            >
              <Moon className="w-4 h-4" />
              {player.sleepRemainingSec !== null && (
                <span className="font-mono text-[10px] tabular-nums">
                  {formatDuration(player.sleepRemainingSec)}
                </span>
              )}
            </button>

            <button
              onClick={() => void handleBookmark()}
              className="hidden sm:inline-flex p-2 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#D90404] cursor-pointer"
              title="Bookmark current paragraph"
              aria-label="Bookmark current paragraph"
            >
              {bookmarkedFlash ? (
                <Check className="w-4 h-4 text-emerald-500" />
              ) : (
                <Bookmark className="w-4 h-4" />
              )}
            </button>

            <button
              onClick={() => toggleMenu('bg')}
              className="hidden lg:inline-flex p-2 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer"
              title="Background playback info"
              aria-label="Background playback info"
            >
              <Info className="w-4 h-4" />
            </button>

            <button
              onClick={() => player.setIsExpanded(true)}
              className="p-2 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#111113] dark:hover:text-white cursor-pointer"
              title="Expand player"
              aria-label="Expand player"
            >
              <ChevronUp className="w-4 h-4" />
            </button>

            <button
              onClick={player.dismissPlayer}
              className="p-2 text-[#6B6B72] hover:text-[#D90404] cursor-pointer"
              title="Close player"
              aria-label="Close player"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
