import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import SiteIcon from '../components/SiteIcon.jsx';
import LiquidSurface from '../components/LiquidSurface.jsx';
import Toggle from '../components/Toggle.jsx';
import {
  clearWallpaper,
  getThemeDefinition,
  loadWallpaperMedia,
  PREDEFINED_THEMES,
  saveWallpaperFile,
  setTheme,
} from '../services/appearanceService.js';
import {
  CHECK_CADENCES,
  getCadenceDefinition,
  getSettings,
  isWhitelistedDestination,
  normalizeWhitelistUrl,
  updateSettings,
} from '../services/linkService.js';
import { shortenUrl } from '../lib/format.js';

export default function SettingsView({ links = [], onFlash, onSettingsChange }) {
  const [settings, setSettings] = useState(null);
  const [wallpaperPreview, setWallpaperPreview] = useState({ kind: 'none', mediaUrl: '', snapshotDataUrl: '' });
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [whitelistFilter, setWhitelistFilter] = useState('');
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
      const def = getThemeDefinition(updated.theme);
      onFlash?.(`Switched to ${def.name} theme`);
    } catch (err) {
      onFlash?.(err.message || 'Could not update theme', 'danger');
    }
  };

  const handleCadenceChange = async (cadenceId) => {
    try {
      const updated = await updateSettings({ checkCadence: cadenceId });
      setSettings(updated);
      onSettingsChange?.(updated);
      const def = getCadenceDefinition(updated.checkCadence);
      onFlash?.(`Auto-Check set to ${def.label}`);
    } catch (err) {
      onFlash?.(err.message || 'Could not update auto-check cadence', 'danger');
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
          ? 'Video wallpaper applied with HD snapshot for popup'
          : 'HD wallpaper applied across dashboard and popup'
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

  const activeThemeId = settings.theme || 'dark';

  return (
    <div className="space-y-4 pb-8">
      {/* Row 1: Predefined Themes */}
      <LiquidSurface as="section" className="space-y-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[13.5px] font-semibold text-white">Predefined Themes</h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Choose a curated color palette for the dashboard and popup
            </p>
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            Active: {getThemeDefinition(activeThemeId).name}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {PREDEFINED_THEMES.map((themeItem) => {
            const selected = activeThemeId === themeItem.id;
            return (
              <button
                key={themeItem.id}
                type="button"
                onClick={() => handleThemeSwitch(themeItem.id)}
                aria-pressed={selected}
                className={`group flex flex-col gap-2 rounded-xl border p-3 text-left transition-all duration-150 active:scale-[0.985] ${
                  selected
                    ? 'border-accent/60 bg-accent/10'
                    : 'border-white/[0.08] bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.05]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center -space-x-1">
                    {themeItem.swatches.map((hex, i) => (
                      <span
                        key={i}
                        className="h-3.5 w-3.5 rounded-full border border-white/20 shadow-sm"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <span className="rounded-md bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-zinc-400">
                    {themeItem.mode}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-medium text-white">
                    {themeItem.name}
                  </span>
                  {selected && (
                    <Icon name="check" className="h-3 w-3 shrink-0 text-accent" />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </LiquidSurface>

      {/* Row 2: Wallpaper */}
      <LiquidSurface as="section" className="space-y-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[13px] font-semibold text-white">Wallpaper</h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Stored locally as native media (1080p snapshot synced for popup).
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
              className="flex items-center gap-1.5 rounded-md border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
            >
              <Icon name="upload" className={`h-3.5 w-3.5 ${uploadingMedia ? 'animate-pulse' : ''}`} />
              {uploadingMedia ? 'Processing…' : 'Upload Media'}
            </button>
            {wallpaperPreview.kind !== 'none' && (
              <button
                type="button"
                onClick={handleClearWallpaper}
                className="flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:border-rose-500/40 hover:text-rose-400"
              >
                Remove
              </button>
            )}
          </div>
        </div>

        {wallpaperPreview.kind !== 'none' && (
          <div className="grid grid-cols-1 gap-4 pt-1 md:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] text-zinc-500">
                <span>Dashboard</span>
                <span className="truncate max-w-[180px]">{wallpaperPreview.fileName}</span>
              </div>
              <div className="relative h-32 w-full overflow-hidden rounded-xl border border-white/[0.1]">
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

            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] text-zinc-500">
                <span>Popup</span>
                {wallpaperPreview.kind === 'video' && <span>HD Frame</span>}
              </div>
              <div className="relative h-32 w-full overflow-hidden rounded-xl border border-white/[0.1]">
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
      </LiquidSurface>

      {/* Row 3: Trusted Whitelist */}
      <LiquidSurface as="section" className="space-y-3.5 rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-[13.5px] font-semibold text-white">Trusted Whitelist</h2>
              <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                {leaveWhitelist.length} active
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              Saved links enabled here open directly without triggering the leave-extension warning
            </p>
          </div>

          {leaveWhitelist.length > 0 && (
            <button
              type="button"
              onClick={handleClearWhitelist}
              className="text-xs font-medium text-zinc-400 transition-colors hover:text-rose-400"
            >
              Clear All
            </button>
          )}
        </div>

        <div className="lr-input-box lr-glass-subtle flex items-center gap-2 rounded-full px-3.5 py-2 focus-within:border-accent/55">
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

        <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06]">
          {eligibleSavedLinks.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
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
                  className="flex items-center justify-between gap-3 py-2.5 px-1 transition-colors hover:bg-white/[0.02]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <SiteIcon url={link.targetUrl} title={link.title} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-zinc-200">
                          {link.title}
                        </span>
                        {link.isResurrected && (
                          <span className="shrink-0 font-mono text-[10px] text-sky-300">
                            successor
                          </span>
                        )}
                      </div>
                      <div className="truncate font-mono text-[11px] text-zinc-500">
                        {shortenUrl(link.targetUrl, 60)}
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
          <div className="border-t border-white/[0.06] pt-3">
            <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
              Saved entries not currently in active vault
            </div>
            <div className="flex flex-wrap gap-3">
              {orphanedEntries.map((entry) => (
                <span
                  key={entry}
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400"
                >
                  <span className="max-w-[260px] truncate">{shortenUrl(entry, 44)}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveWhitelistUrl(entry)}
                    aria-label={`Remove ${entry} from whitelist`}
                    className="text-zinc-500 hover:text-rose-400"
                  >
                    <Icon name="x-circle" className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </LiquidSurface>

      {/* Row 4: Auto-Check Cadence */}
      <LiquidSurface as="section" className="space-y-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13.5px] font-semibold text-white">Auto-Check Cadence</h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Choose how often saved links are checked in the background
            </p>
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            {getCadenceDefinition(settings?.checkCadence).label}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {CHECK_CADENCES.map((cadence) => {
            const active = (settings?.checkCadence || 'monthly') === cadence.id;
            return (
              <button
                key={cadence.id}
                type="button"
                onClick={() => handleCadenceChange(cadence.id)}
                aria-pressed={active}
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition-all duration-150 active:scale-[0.98] ${
                  active
                    ? 'border-accent/60 bg-accent/10 text-white'
                    : 'border-white/[0.08] bg-white/[0.02] text-zinc-300 hover:border-white/20 hover:bg-white/[0.05]'
                }`}
              >
                <span className="text-xs font-medium">{cadence.label}</span>
                <span className="mt-1 font-mono text-[10px] text-zinc-500">{cadence.note}</span>
              </button>
            );
          })}
        </div>
      </LiquidSurface>
    </div>
  );
}
