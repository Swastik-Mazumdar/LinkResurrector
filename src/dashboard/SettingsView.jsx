import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import SiteIcon from '../components/SiteIcon.jsx';
import Toggle from '../components/Toggle.jsx';
import {
  clearWallpaper,
  loadWallpaperMedia,
  saveWallpaperFile,
  setTheme,
} from '../services/appearanceService.js';
import { getBackendHealth } from '../services/backend.js';
import {
  getSettings,
  isWhitelistedDestination,
  normalizeWhitelistUrl,
  updateSettings,
} from '../services/linkService.js';
import { shortenUrl } from '../lib/format.js';

const EASE = [0.22, 1, 0.36, 1];

export default function SettingsView({ links = [], onFlash, onSettingsChange }) {
  const [settings, setSettings] = useState(null);
  const [wallpaperPreview, setWallpaperPreview] = useState({ kind: 'none', mediaUrl: '', snapshotDataUrl: '' });
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [whitelistFilter, setWhitelistFilter] = useState('');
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
          ? 'Live HD video wallpaper applied & crisp snapshot saved for popup'
          : 'High-definition wallpaper applied to dashboard & popup'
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

  const handleToggleWhitelist = async (link, enable) => {
    const isResurrected = Boolean(link.successorVerified && link.successorUrl);
    const targetUrl = normalizeWhitelistUrl(isResurrected ? link.successorUrl : link.url);
    if (!targetUrl) {
      onFlash?.('Only valid HTTP/HTTPS destinations can be whitelisted.', 'danger');
      return;
    }

    const current = Array.isArray(settings?.leaveWhitelist) ? settings.leaveWhitelist : [];
    const nextList = enable
      ? [...current, targetUrl]
      : current.filter((entry) => normalizeWhitelistUrl(entry) !== targetUrl);

    try {
      const updated = await updateSettings({ leaveWhitelist: nextList });
      setSettings(updated);
      onSettingsChange?.(updated);
      onFlash?.(enable ? `Whitelisted ${link.title}` : `Removed ${link.title} from whitelist`);
    } catch (err) {
      onFlash?.(err.message || 'Could not update whitelist', 'danger');
    }
  };

  const handleRemoveWhitelistUrl = async (rawUrl) => {
    const target = normalizeWhitelistUrl(rawUrl);
    const current = Array.isArray(settings?.leaveWhitelist) ? settings.leaveWhitelist : [];
    const nextList = current.filter((entry) => normalizeWhitelistUrl(entry) !== target);
    const updated = await updateSettings({ leaveWhitelist: nextList });
    setSettings(updated);
    onSettingsChange?.(updated);
    onFlash?.('Whitelist entry removed');
  };

  const handleClearWhitelist = async () => {
    const updated = await updateSettings({ leaveWhitelist: [] });
    setSettings(updated);
    onSettingsChange?.(updated);
    onFlash?.('Cleared navigation whitelist');
  };

  const eligibleSavedLinks = useMemo(() => {
    const q = whitelistFilter.trim().toLowerCase();
    return links
      .filter((link) => link.status !== 'dead')
      .map((link) => {
        const isResurrected = Boolean(link.successorVerified && link.successorUrl);
        const targetUrl = normalizeWhitelistUrl(isResurrected ? link.successorUrl : link.url);
        return { ...link, isResurrected, targetUrl };
      })
      .filter((item) => item.targetUrl)
      .filter((item) => {
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.targetUrl.toLowerCase().includes(q)
        );
      });
  }, [links, whitelistFilter]);

  const leaveWhitelist = Array.isArray(settings?.leaveWhitelist) ? settings.leaveWhitelist : [];
  const orphanedEntries = useMemo(() => {
    const covered = new Set(eligibleSavedLinks.map((item) => item.targetUrl));
    return leaveWhitelist.filter((entry) => !covered.has(entry));
  }, [eligibleSavedLinks, leaveWhitelist]);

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
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: EASE }}
        className="rounded-2xl border border-white/10 bg-panel/90 p-6 shadow-card space-y-5"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Icon name={isLight ? 'sun' : 'moon'} className="h-4 w-4 text-crimson" />
            Theme
          </h2>

          <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-obsidian p-1">
            <button
              type="button"
              onClick={() => handleThemeSwitch('dark')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                !isLight ? 'bg-crimson text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon name="moon" className="h-3.5 w-3.5" />
              Dark
            </button>
            <button
              type="button"
              onClick={() => handleThemeSwitch('light')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                isLight ? 'bg-crimson text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon name="sun" className="h-3.5 w-3.5" />
              Light
            </button>
          </div>
        </div>

        <div className="border-t border-white/10 pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <Icon name="image" className="h-4 w-4 text-crimson" />
                Wallpaper
                <span className="text-xs font-normal text-zinc-500">HD Image or Video</span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-500">
                Displayed at native clarity across dashboard and 1080p snapshot in popup.
              </p>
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
                className="flex items-center gap-2 rounded-lg bg-crimson px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-crimson-deep active:scale-[0.98] disabled:opacity-50"
              >
                <Icon name="upload" className={`h-3.5 w-3.5 ${uploadingMedia ? 'animate-pulse' : ''}`} />
                {uploadingMedia ? 'Processing…' : 'Upload Picture / Video'}
              </button>
              {wallpaperPreview.kind !== 'none' && (
                <button
                  type="button"
                  onClick={handleClearWallpaper}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-crimson/50 hover:text-crimson"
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
                <div className="relative h-36 w-full overflow-hidden rounded-lg border border-white/10">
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
                    <span className="text-[10px] text-zinc-500">HD Snapshot</span>
                  )}
                </div>
                <div className="relative h-36 w-full overflow-hidden rounded-lg border border-white/10">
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

      {/* Trusted Links Whitelist (Leave-Extension Warning Bypass) */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.04, ease: EASE }}
        className="rounded-2xl border border-white/10 bg-panel/90 p-6 shadow-card space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Icon name="shield" className="h-4 w-4 text-crimson" />
              <h2 className="text-sm font-semibold text-white">Trusted Whitelist</h2>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-400">
                {leaveWhitelist.length} trusted
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Sites selected from your saved links list skip the leave-extension warning when opened.
            </p>
          </div>

          {leaveWhitelist.length > 0 && (
            <button
              type="button"
              onClick={handleClearWhitelist}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-crimson/40 hover:text-crimson"
            >
              Clear All
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-obsidian px-3 py-2 focus-within:border-crimson/55 transition-colors">
          <Icon name="search" className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <input
            type="text"
            value={whitelistFilter}
            onChange={(e) => setWhitelistFilter(e.target.value)}
            placeholder="Filter saved links to whitelist…"
            aria-label="Filter saved links for whitelist"
            className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
          />
          {whitelistFilter && (
            <button
              type="button"
              onClick={() => setWhitelistFilter('')}
              className="text-[11px] text-zinc-400 hover:text-white"
            >
              Clear
            </button>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/10 bg-obsidian/50">
          {eligibleSavedLinks.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-zinc-500">
              {whitelistFilter
                ? 'No non-dead saved links match your filter.'
                : 'No eligible active or verified-successor links in your vault yet.'}
            </div>
          ) : (
            eligibleSavedLinks.map((link) => {
              const whitelisted = isWhitelistedDestination(link.targetUrl, leaveWhitelist);
              return (
                <div
                  key={link.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-white/[0.025]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <SiteIcon url={link.targetUrl} title={link.title} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-white">
                          {link.title}
                        </span>
                        {link.isResurrected && (
                          <span className="shrink-0 rounded-full border border-crimson/35 bg-crimson/10 px-1.5 py-0.2 text-[9px] font-medium text-crimson">
                            Successor
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-zinc-500">
                        {shortenUrl(link.targetUrl, 58)}
                      </div>
                    </div>
                  </div>

                  <Toggle
                    on={whitelisted}
                    label={`Whitelist ${link.title}`}
                    onChange={(enable) => handleToggleWhitelist(link, enable)}
                  />
                </div>
              );
            })
          )}
        </div>

        {orphanedEntries.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[11px] font-medium text-zinc-400">
              Saved whitelist URLs not currently shown above
            </div>
            <div className="flex flex-wrap gap-1.5">
              {orphanedEntries.map((entry) => (
                <span
                  key={entry}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300"
                >
                  <span className="max-w-[240px] truncate">{shortenUrl(entry, 42)}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveWhitelistUrl(entry)}
                    aria-label={`Remove ${entry} from whitelist`}
                    className="text-zinc-500 hover:text-crimson"
                  >
                    <Icon name="x-circle" className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </motion.section>

      {/* Engine Status */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.08, ease: EASE }}
        className="flex items-center justify-between rounded-2xl border border-white/10 bg-panel/90 px-6 py-4 shadow-card"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-white">
          <Icon name="monitor" className="h-4 w-4 text-crimson" />
          Recovery Engine
        </div>
        <span
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
            helperHealth?.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400'
              : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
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
