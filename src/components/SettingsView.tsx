import { useState } from 'react';
import { Download, Loader2, LogOut } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PLAYBACK_SPEED_PRESETS, TTS_VOICES, type ReadingWidth } from '../shared/types.ts';

export function SettingsView() {
  const { profile, updatePreferences, signOut } = useAuth();
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  if (!profile) return null;

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    setZipError(null);
    try {
      const res = await authFetch('/api/export/zip');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not download standalone ZIP.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'quant-standalone.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingZip(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-10">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#111113] dark:text-white">
          Settings
        </h1>
        <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-1">
          Preferences sync automatically to your account across devices.
        </p>
      </div>

      {/* Audio Defaults */}
      <section className="space-y-5 pt-6 border-t border-black/10 dark:border-white/[0.08]">
        <h2 className="text-sm font-semibold text-[#111113] dark:text-white">
          Audio &amp; voice defaults
        </h2>

        <div className="space-y-2">
          <label className="text-xs text-[#6B6B72] dark:text-[#8E8E95] block">Preferred narrator voice</label>
          <div className="grid sm:grid-cols-2 gap-2">
            {TTS_VOICES.map((voice) => {
              const active = profile.preferredVoice === voice.id;
              return (
                <button
                  key={voice.id}
                  onClick={() => void updatePreferences({ preferredVoice: voice.id })}
                  className={`p-3.5 rounded-md border text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-[#D90404] bg-[#D90404]/[0.08]'
                      : 'border-black/10 dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#111113] dark:text-white">{voice.name}</p>
                  <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-0.5">{voice.style}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs text-[#6B6B72] dark:text-[#8E8E95]">Default playback speed</label>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#111113] dark:text-white">
              {profile.preferredSpeed}x
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PLAYBACK_SPEED_PRESETS.map((spd) => (
              <button
                key={spd}
                onClick={() => void updatePreferences({ preferredSpeed: spd })}
                className={`px-3 py-1.5 rounded-md font-mono text-xs tabular-nums cursor-pointer ${
                  Math.abs(profile.preferredSpeed - spd) < 0.01
                    ? 'bg-[#D90404] text-white font-semibold'
                    : 'bg-black/[0.05] dark:bg-white/[0.06] text-[#111113] dark:text-[#D4D4D8] hover:bg-black/10 dark:hover:bg-white/12'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between py-2 cursor-pointer">
          <div>
            <p className="text-sm font-medium text-[#111113] dark:text-white">Continuous chapter playback</p>
            <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95]">
              Automatically advance into the next chapter without stopping audio.
            </p>
          </div>
          <input
            type="checkbox"
            checked={profile.continuousPlayback}
            onChange={(e) => void updatePreferences({ continuousPlayback: e.target.checked })}
            className="accent-[#D90404] w-4 h-4 cursor-pointer"
          />
        </label>
      </section>

      {/* Reading Defaults */}
      <section className="space-y-5 pt-6 border-t border-black/10 dark:border-white/[0.08]">
        <h2 className="text-sm font-semibold text-[#111113] dark:text-white">
          Reading interface
        </h2>

        <div className="flex items-center justify-between gap-4">
          <span className="text-sm text-[#111113] dark:text-white">Color theme</span>
          <div className="flex items-center gap-1 p-1 rounded-md bg-black/[0.05] dark:bg-white/[0.06]">
            {(['dark', 'light'] as const).map((t) => (
              <button
                key={t}
                onClick={() => void updatePreferences({ readingTheme: t })}
                className={`px-3.5 py-1.5 text-xs font-medium capitalize rounded-[4px] cursor-pointer ${
                  profile.readingTheme === t
                    ? 'bg-white dark:bg-[#232327] text-[#111113] dark:text-white shadow-xs'
                    : 'text-[#6B6B72] dark:text-[#8E8E95]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-sm text-[#111113] dark:text-white">Default reading width</span>
          <div className="flex items-center gap-1 p-1 rounded-md bg-black/[0.05] dark:bg-white/[0.06]">
            {(['narrow', 'normal', 'wide'] as ReadingWidth[]).map((w) => (
              <button
                key={w}
                onClick={() => void updatePreferences({ readingWidth: w })}
                className={`px-3 py-1.5 text-xs font-medium capitalize rounded-[4px] cursor-pointer ${
                  profile.readingWidth === w
                    ? 'bg-white dark:bg-[#232327] text-[#111113] dark:text-white shadow-xs'
                    : 'text-[#6B6B72] dark:text-[#8E8E95]'
                }`}
              >
                {w}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between py-2 cursor-pointer">
          <div>
            <p className="text-sm font-medium text-[#111113] dark:text-white">Auto-scroll with speech</p>
            <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95]">
              Keep the currently spoken paragraph centered in the reader.
            </p>
          </div>
          <input
            type="checkbox"
            checked={profile.autoScroll}
            onChange={(e) => void updatePreferences({ autoScroll: e.target.checked })}
            className="accent-[#D90404] w-4 h-4 cursor-pointer"
          />
        </label>
      </section>

      {/* Background playback honest capability note */}
      <section className="space-y-2 pt-6 border-t border-black/10 dark:border-white/[0.08]">
        <h2 className="text-sm font-semibold text-[#111113] dark:text-white">
          Background playback behavior
        </h2>
        <p className="text-xs leading-relaxed text-[#6B6B72] dark:text-[#A1A1AA]">
          QUANT uses a persistent HTML5 audio stream with Media Session API integration so playback continues when
          switching tabs, using other apps, or locking your phone screen on supported Android and desktop browsers.
          Lock-screen play/pause and track controls appear automatically when audio is active. If the browser app is
          fully closed or force-stopped by the operating system, audio pauses and resumes from your last saved position
          when you return.
        </p>
      </section>

      {/* Standalone Export */}
      <section className="space-y-3 pt-6 border-t border-black/10 dark:border-white/[0.08]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#111113] dark:text-white">
              Standalone export
            </h2>
            <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95] mt-0.5">
              Download <span className="font-mono">quant-standalone.zip</span> with source files, <span className="font-mono">dist/</span>, <span className="font-mono">tsconfig.json</span>, <span className="font-mono">netlify.toml</span>, and <span className="font-mono">DEPLOY.md</span> (no secrets included).
            </p>
          </div>
          <button
            onClick={() => void handleDownloadZip()}
            disabled={downloadingZip}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-[#D90404] hover:bg-[#B80303] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
          >
            {downloadingZip ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{downloadingZip ? 'Preparing…' : 'Download ZIP'}</span>
          </button>
        </div>
        {zipError && <p className="text-xs text-[#D90404]">{zipError}</p>}
      </section>

      {/* Account */}
      <section className="pt-6 border-t border-black/10 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-[#111113] dark:text-white">
            {profile.displayName || 'QUANT Account'}
          </p>
          <p className="text-xs text-[#6B6B72] dark:text-[#8E8E95]">{profile.email}</p>
        </div>

        <button
          onClick={() => void signOut()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium text-[#111113] dark:text-white hover:border-[#D90404] hover:text-[#D90404] transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out</span>
        </button>
      </section>
    </div>
  );
}
