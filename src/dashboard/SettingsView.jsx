import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import {
  clearWallpaper,
  loadWallpaperMedia,
  saveWallpaperFile,
  setTheme,
} from '../services/appearanceService.js';
import { getBackendHealth } from '../services/backend.js';
import { getSettings } from '../services/linkService.js';

export default function SettingsView({ onFlash, onSettingsChange }) {
  const [settings, setSettings] = useState(null);
  const [wallpaperPreview, setWallpaperPreview] = useState({ kind: 'none', mediaUrl: '', snapshotDataUrl: '' });
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [helperHealth, setHelperHealth] = useState(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    let activeObjectUrl = null;
    (async () => {
      const s = await getSettings();
      setSettings(s);
      const media = await loadWallpaperMedia();
      if (media?.isObjectUrl && media.mediaUrl) activeObjectUrl = media.mediaUrl;
      setWallpaperPreview(media);
    })().catch(() => {});

    getBackendHealth().then(setHelperHealth).catch(() => setHelperHealth({ ok: false }));

    return () => {
      if (activeObjectUrl) {
        try { URL.revokeObjectURL(activeObjectUrl); } catch {}
      }
    };
  }, []);

  const handleThemeSwitch = async (nextTheme) => {
    try {
      const updated = await setTheme(nextTheme);
      setSettings(updated);
      onSettingsChange?.(updated);
      onFlash?.(`Switched to ${nextTheme === 'light' ? 'Light' : 'Dark'} Mode`);
    } catch (err) {
      onFlash?.(err.message || 'Could not update theme', 'danger');
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMedia(true);
    try {
      const meta = await saveWallpaperFile(file);
      const media = await loadWallpaperMedia();
      setWallpaperPreview(media);
      const latest = await getSettings();
      setSettings(latest);
      onSettingsChange?.(latest);
      onFlash?.(
        meta.kind === 'video'
          ? 'Live video wallpaper applied & snapshot saved for popup!'
          : 'Wallpaper image applied to dashboard & popup!'
      );
    } catch (err) {
      onFlash?.(err.message || 'Wallpaper upload failed', 'danger');
    } finally {
      setUploadingMedia(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleClearWallpaper = async () => {
    await clearWallpaper();
    const latest = await getSettings();
    setSettings(latest);
    setWallpaperPreview({ kind: 'none', mediaUrl: '', snapshotDataUrl: '' });
    onSettingsChange?.(latest);
    onFlash?.('Wallpaper removed');
  };

  if (!settings) {
    return (
      <div className="flex h-48 items-center justify-center text-xs text-zinc-500">
        Loading settings…
      </div>
    );
  }

  const isLight = settings.theme === 'light';

  return (
    <div className="space-y-6 pb-8">
      {/* Theme & Wallpaper */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded-2xl border border-white/10 bg-panel/80 p-6 space-y-5"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Icon name={isLight ? 'sun' : 'moon'} className="h-4 w-4 text-crimson" />
            Theme
          </h2>

          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-obsidian p-1">
            <button
              type="button"
              onClick={() => handleThemeSwitch('dark')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                !isLight ? 'bg-crimson text-white shadow-glow-xs' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon name="moon" className="h-3.5 w-3.5" />
              Dark
            </button>
            <button
              type="button"
              onClick={() => handleThemeSwitch('light')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                isLight ? 'bg-crimson text-white shadow-glow-xs' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon name="sun" className="h-3.5 w-3.5" />
              Light
            </button>
          </div>
        </div>

        <div className="border-t border-white/10 pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Icon name="image" className="h-4 w-4 text-crimson" />
              Wallpaper
              <span className="text-xs font-normal text-zinc-500">Image or video</span>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime,video/ogg"
                onChange={handleFileChange}
                className="hidden"
                aria-label="Upload wallpaper image or video"
              />
              <button
                type="button"
                disabled={uploadingMedia}
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-2 rounded-lg bg-crimson px-3.5 py-2 text-xs font-semibold text-white shadow-glow-xs hover:bg-crimson-deep disabled:opacity-50"
              >
                <Icon name="upload" className={`h-3.5 w-3.5 ${uploadingMedia ? 'animate-bounce' : ''}`} />
                {uploadingMedia ? 'Processing…' : 'Upload Picture / Video'}
              </button>
              {wallpaperPreview.kind !== 'none' && (
                <button
                  type="button"
                  onClick={handleClearWallpaper}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-300 hover:border-crimson/50 hover:text-crimson"
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                  Remove
                </button>
              )}
            </div>
          </div>

          {wallpaperPreview.kind !== 'none' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-obsidian/70 p-3">
                <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <Icon name={wallpaperPreview.kind === 'video' ? 'video' : 'image'} className="h-3.5 w-3.5 text-crimson" />
                    Dashboard
                  </span>
                  <span className="truncate max-w-[160px] text-zinc-500">{wallpaperPreview.fileName}</span>
                </div>
                <div className="relative h-32 w-full overflow-hidden rounded-lg border border-white/10">
                  {wallpaperPreview.kind === 'video' && wallpaperPreview.mediaUrl ? (
                    <video
                      src={wallpaperPreview.mediaUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      src={wallpaperPreview.mediaUrl || wallpaperPreview.snapshotDataUrl}
                      alt="Dashboard wallpaper"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-obsidian/70 p-3">
                <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <Icon name="image" className="h-3.5 w-3.5 text-emerald-400" />
                    Popup
                  </span>
                  {wallpaperPreview.kind === 'video' && (
                    <span className="text-[10px] text-zinc-500">Snapshot</span>
                  )}
                </div>
                <div className="relative h-32 w-full overflow-hidden rounded-lg border border-white/10">
                  {wallpaperPreview.snapshotDataUrl ? (
                    <img
                      src={wallpaperPreview.snapshotDataUrl}
                      alt="Popup wallpaper"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                      Snapshot unavailable
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </motion.section>

      {/* Engine Status */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.05 }}
        className="flex items-center justify-between rounded-2xl border border-white/10 bg-panel/80 px-6 py-4"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-white">
          <Icon name="monitor" className="h-4 w-4 text-crimson" />
          Recovery Engine
        </div>
        <span
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
            helperHealth?.ok
              ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-400'
              : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${helperHealth?.ok ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          {helperHealth?.ok
            ? (helperHealth.runtime === 'daemon' ? 'Local Daemon' : helperHealth.runtime === 'native-messaging' ? 'Native Helper' : 'Ready')
            : 'Initializing'}
        </span>
      </motion.section>
    </div>
  );
}
