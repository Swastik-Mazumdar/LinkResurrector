import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import Logo from '../components/Logo.jsx';
import Icon from '../components/Icon.jsx';
import Toggle from '../components/Toggle.jsx';
import AnimatedNumber from '../components/AnimatedNumber.jsx';
import Toast from '../components/Toast.jsx';
import SiteIcon from '../components/SiteIcon.jsx';
import LeaveWarningModal from '../components/LeaveWarningModal.jsx';
import {
  addLink,
  AUTO_SYNC_LABEL,
  getLinks,
  getSettings,
  isWhitelistedDestination,
  LINK_CATEGORIES,
  normalizeWhitelistUrl,
  setMonitoring,
} from '../services/linkService.js';
import { applyThemeToDocument, loadWallpaperMedia } from '../services/appearanceService.js';
import { countByStatus, domainOf, timeAgo } from '../lib/format.js';

const EASE = [0.22, 1, 0.36, 1];

const NO_COPY_HANDLERS = {
  draggable: false,
  onCopy: (e) => e.preventDefault(),
  onCut: (e) => e.preventDefault(),
  onContextMenu: (e) => e.preventDefault(),
  onDragStart: (e) => e.preventDefault(),
  style: { userSelect: 'none', WebkitUserSelect: 'none' },
};

export default function PopupApp() {
  const [links, setLinks] = useState([]);
  const [monitoring, setMonitoringState] = useState(true);
  const [theme, setThemeState] = useState('dark');
  const [leaveWhitelist, setLeaveWhitelist] = useState([]);
  const [pendingExternalUrl, setPendingExternalUrl] = useState(null);
  const [wallpaper, setWallpaper] = useState({ kind: 'none', mediaUrl: '', snapshotDataUrl: '' });
  const [toast, setToast] = useState(null);
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState('Auto');
  const [listFilter, setListFilter] = useState('all');
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const objectUrlRef = useRef(null);

  const syncSettingsAndMedia = useCallback(async () => {
    try {
      const settings = await getSettings();
      setMonitoringState(settings.monitoring);
      setThemeState(settings.theme || 'dark');
      setLeaveWhitelist(Array.isArray(settings.leaveWhitelist) ? settings.leaveWhitelist : []);
      applyThemeToDocument(settings.theme || 'dark');

      const media = await loadWallpaperMedia();
      if (objectUrlRef.current && objectUrlRef.current !== media.mediaUrl) {
        try { URL.revokeObjectURL(objectUrlRef.current); } catch {}
        objectUrlRef.current = null;
      }
      if (media.isObjectUrl && media.mediaUrl) {
        objectUrlRef.current = media.mediaUrl;
      }
      setWallpaper(media);
    } catch {}
  }, []);

  useEffect(() => {
    (async () => {
      setLinks(await getLinks());
      await syncSettingsAndMedia();

      // Auto-detect current active tab as a starting convenience
      if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
        try {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (tab?.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
            setUrlInput(tab.url);
            const cleanedTitle = (tab.title || tab.url)
              .replace(/^\s*\(\d+\)\s*/, '')
              .replace(/^\s*\[\d+\]\s*/, '')
              .trim();
            setTitleInput(cleanedTitle);
          }
        } catch {
          /* ignore preview mode query */
        }
      }
    })().catch(() => {});

    let cleanupStorage = () => {};
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      const onChanged = (changes, area) => {
        if (area !== 'local') return;
        if (Array.isArray(changes?.lr_links?.newValue)) {
          setLinks(changes.lr_links.newValue);
        }
        if (changes?.lr_settings?.newValue) {
          void syncSettingsAndMedia();
        }
      };
      chrome.storage.onChanged.addListener(onChanged);
      cleanupStorage = () => chrome.storage.onChanged.removeListener(onChanged);
    }

    return () => {
      cleanupStorage();
      if (objectUrlRef.current) {
        try { URL.revokeObjectURL(objectUrlRef.current); } catch {}
      }
    };
  }, [syncSettingsAndMedia]);

  const flash = useCallback((message, tone = 'default') => {
    setToast({ id: Date.now(), message, tone });
    setTimeout(() => setToast(null), 2200);
  }, []);

  const openExternalSafely = useCallback((rawUrl) => {
    const safe = normalizeWhitelistUrl(rawUrl);
    if (!safe) return;
    window.open(safe, '_blank', 'noopener,noreferrer');
  }, []);

  const handleOpenExternal = useCallback((rawUrl) => {
    const safe = normalizeWhitelistUrl(rawUrl);
    if (!safe) return;
    if (isWhitelistedDestination(safe, leaveWhitelist)) {
      openExternalSafely(safe);
      return;
    }
    setPendingExternalUrl(safe);
  }, [leaveWhitelist, openExternalSafely]);

  const counts = countByStatus(links);
  const activeCount = counts.active;
  const resurrectedCount = counts.resurrected;
  const deadCount = counts.dead;

  const activeLinks = links.filter((link) => link.status === 'active');
  const resurrectedLinks = links.filter(
    (link) => link.status !== 'dead' && (link.status === 'resurrected' || (link.successorVerified && link.successorUrl))
  );
  const deadLinks = links.filter((link) => link.status === 'dead');

  const displayList = (
    listFilter === 'active'
      ? activeLinks
      : listFilter === 'resurrected'
        ? resurrectedLinks
        : listFilter === 'dead'
          ? deadLinks
          : [...resurrectedLinks, ...activeLinks, ...deadLinks]
  ).sort((a, b) => (b.lastChecked ?? b.addedAt ?? 0) - (a.lastChecked ?? a.addedAt ?? 0));

  const handleToggle = async (next) => {
    setMonitoringState(next);
    try {
      await setMonitoring(next);
    } catch {
      /* preview mode: state already updated */
    }
    flash(next ? 'Monitoring enabled' : 'Monitoring paused', next ? 'default' : 'danger');
  };

  const handleSaveLink = async (e) => {
    e?.preventDefault();
    const targetUrl = urlInput.trim();
    if (!targetUrl) {
      flash('Please enter a website link', 'danger');
      return;
    }

    setSaving(true);
    try {
      const cleanTitle = titleInput.trim() || targetUrl;
      const result = await addLink({ title: cleanTitle, url: targetUrl, category });
      if (result.added) {
        setLinks(await getLinks());
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
          chrome.runtime.sendMessage({ type: 'LR_RECOVER_LINK', linkId: result.link.id }, () => void chrome.runtime.lastError);
        }
        flash('Link saved to vault — checking now');
        setUrlInput('');
        setTitleInput('');
      } else {
        flash('Already in your vault', 'danger');
      }
    } catch (err) {
      flash(err.message || 'Could not save this link', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenDashboard = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open('dashboard.html', '_blank');
    }
  };

  const wallpaperSrc = wallpaper.mediaUrl || wallpaper.snapshotDataUrl;
  const hasWallpaper = wallpaper.kind !== 'none' && Boolean(wallpaperSrc);

  return (
    <div className={`relative w-[390px] min-h-[480px] overflow-hidden bg-obsidian p-4 text-frost ${hasWallpaper ? 'lr-has-wallpaper lr-wallpaper-surface' : ''}`}>
      {/* Wallpaper Background Layer rendered at crisp HD quality without blur filter */}
      {hasWallpaper && (
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          {wallpaper.kind === 'video' && wallpaper.mediaUrl && wallpaper.isObjectUrl !== false ? (
            <video
              key={wallpaper.mediaUrl}
              src={wallpaper.mediaUrl}
              autoPlay
              loop
              muted
              playsInline
              className="h-full w-full object-cover"
            />
          ) : (
            <img src={wallpaperSrc} alt="" className="h-full w-full object-cover" />
          )}
          <div
            className={`absolute inset-0 ${
              theme === 'light'
                ? 'bg-gradient-to-b from-white/35 via-white/25 to-white/45'
                : 'bg-gradient-to-b from-black/30 via-black/20 to-black/45'
            }`}
          />
        </div>
      )}

      <div className="relative z-10">
        {/* Header */}
        <div className="flex items-center justify-between">
          <Logo size="sm" />
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-400">
            v1.2.0
          </span>
        </div>

        {/* Monitoring toggle card */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE }}
          className="mt-3.5 flex items-center justify-between rounded-xl border border-white/10 bg-panel/90 px-3.5 py-3 shadow-card"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                monitoring
                  ? 'border-crimson/40 bg-crimson/10 text-crimson'
                  : 'border-white/10 text-zinc-500'
              }`}
            >
              <Icon name="power" className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">Link Monitoring</div>
              <div className="truncate text-[11px] text-zinc-500">
                {monitoring ? 'Active — continuous 404 monitoring' : 'Paused — automatic checks suspended'}
              </div>
            </div>
          </div>
          <Toggle on={monitoring} onChange={handleToggle} label="Toggle link monitoring" />
        </motion.div>

        {/* Live counters */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, delay: 0.04, ease: EASE }}
          className="mt-3 grid grid-cols-3 gap-2"
        >
          <button
            type="button"
            onClick={() => setListFilter((prev) => (prev === 'active' ? 'all' : 'active'))}
            className={`rounded-xl border p-2.5 text-left transition-colors ${
              listFilter === 'active'
                ? 'border-emerald-500/45 bg-emerald-500/[0.1]'
                : 'border-white/10 bg-panel/90 hover:border-white/20'
            }`}
          >
            <div className="flex items-center gap-1 text-[9px] font-medium uppercase tracking-wider text-emerald-400">
              <Icon name="shield" className="h-3 w-3" />
              Active
            </div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-white">
              <AnimatedNumber value={activeCount} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setListFilter((prev) => (prev === 'resurrected' ? 'all' : 'resurrected'))}
            className={`rounded-xl border p-2.5 text-left transition-colors ${
              listFilter === 'resurrected'
                ? 'border-crimson/55 bg-crimson/[0.12]'
                : 'border-white/10 bg-panel/90 hover:border-white/20'
            }`}
          >
            <div className="flex items-center gap-1 text-[9px] font-medium uppercase tracking-wider text-crimson">
              <Icon name="archive" className="h-3 w-3" />
              Successors
            </div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-crimson">
              <AnimatedNumber value={resurrectedCount} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setListFilter((prev) => (prev === 'dead' ? 'all' : 'dead'))}
            className={`rounded-xl border p-2.5 text-left transition-colors ${
              listFilter === 'dead'
                ? 'border-crimson/45 bg-white/[0.06]'
                : 'border-white/10 bg-panel/90 hover:border-white/20'
            }`}
          >
            <div className="flex items-center gap-1 text-[9px] font-medium uppercase tracking-wider text-zinc-400">
              <Icon name="x-circle" className="h-3 w-3" />
              Dead
            </div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-zinc-400">
              <AnimatedNumber value={deadCount} />
            </div>
          </button>
        </motion.div>

        {/* Scrollable list of links */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, delay: 0.08, ease: EASE }}
          className="mt-3 rounded-xl border border-white/10 bg-panel/90 p-2.5 shadow-card"
        >
          <div className="flex items-center justify-between pb-2 border-b border-white/5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
              <Icon name="link" className="h-3.5 w-3.5 text-crimson" />
              <span>
                {listFilter === 'dead'
                  ? 'Permanently Dead'
                  : listFilter === 'active'
                    ? 'Active Links'
                    : listFilter === 'resurrected'
                      ? 'Verified Successors'
                      : 'Saved Links'}
              </span>
              <span className="rounded-full bg-white/[0.08] px-1.5 py-0.2 text-[9px] tabular-nums text-zinc-400">
                {displayList.length}
              </span>
            </div>

            <div className="flex items-center gap-1 text-[10px]">
              <button
                type="button"
                onClick={() => setListFilter('all')}
                className={`rounded px-1.5 py-0.5 transition-colors ${
                  listFilter === 'all'
                    ? 'bg-white/15 font-medium text-white'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setListFilter('active')}
                className={`rounded px-1.5 py-0.5 transition-colors ${
                  listFilter === 'active'
                    ? 'bg-emerald-500/20 font-medium text-emerald-300'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                Active
              </button>
              <button
                type="button"
                onClick={() => setListFilter('resurrected')}
                className={`rounded px-1.5 py-0.5 transition-colors ${
                  listFilter === 'resurrected'
                    ? 'bg-crimson/20 font-medium text-crimson'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                Successors
              </button>
              <button
                type="button"
                onClick={() => setListFilter('dead')}
                className={`rounded px-1.5 py-0.5 transition-colors ${
                  listFilter === 'dead'
                    ? 'bg-white/15 font-medium text-zinc-200'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                Dead
              </button>
            </div>
          </div>

          <div className="mt-2 max-h-[180px] space-y-1.5 overflow-y-auto pr-1">
            {displayList.length === 0 ? (
              <div className="py-4 text-center text-xs text-zinc-500">
                {listFilter === 'dead'
                  ? 'No permanently dead links found.'
                  : listFilter === 'active'
                    ? 'No active links found.'
                    : listFilter === 'resurrected'
                      ? 'No verified successor links found.'
                      : 'No saved links found.'}
              </div>
            ) : (
              displayList.map((link) => {
                const isDead = link.status === 'dead';
                const isResurrected = Boolean(!isDead && (link.status === 'resurrected' || (link.successorVerified && link.successorUrl)));
                const targetUrl = isResurrected && link.successorUrl ? link.successorUrl : link.url;
                const safeDestination = normalizeWhitelistUrl(targetUrl);

                if (isDead || !safeDestination) {
                  return (
                    <div
                      key={link.id}
                      {...NO_COPY_HANDLERS}
                      title="Permanently Dead: locked against opening or copying"
                      className="flex cursor-not-allowed items-center gap-2.5 rounded-lg border border-white/5 bg-white/[0.015] p-2 text-left opacity-75 select-none"
                    >
                      <SiteIcon url={targetUrl} title={link.title} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-zinc-400 line-through decoration-zinc-600">
                            {link.title}
                          </span>
                          <span
                            className={`shrink-0 rounded-full border px-1.5 py-0.2 text-[9px] font-medium ${
                              link.isLastKnownUrl
                                ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                                : 'border-white/10 bg-white/[0.04] text-zinc-400'
                            }`}
                          >
                            {link.isLastKnownUrl ? 'Locked · Dead' : 'Dead'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                          <span className="truncate">
                            {link.isLastKnownUrl && link.lastKnownUrl
                              ? `Last known (locked): ${domainOf(link.lastKnownUrl)}`
                              : link.unverifiedSuccessorUrl
                                ? `Unverified (locked): ${domainOf(link.unverifiedSuccessorUrl)}`
                                : `Locked: ${domainOf(link.url)}`}
                          </span>
                          <span>·</span>
                          <span className="shrink-0 tabular-nums">
                            {timeAgo(link.lastChecked ?? link.addedAt)}
                          </span>
                        </div>
                      </div>
                      <Icon name="lock" className="h-3 w-3 shrink-0 text-zinc-500" />
                    </div>
                  );
                }

                return (
                  <button
                    key={link.id}
                    type="button"
                    onClick={() => handleOpenExternal(safeDestination)}
                    title={isResurrected ? `Open verified successor: ${safeDestination}` : `Open website: ${safeDestination}`}
                    className={`group flex w-full items-center gap-2.5 rounded-lg border p-2 text-left transition-colors ${
                      isResurrected
                        ? 'border-crimson/25 bg-crimson/[0.05] hover:border-crimson/45 hover:bg-crimson/[0.09]'
                        : 'border-white/5 bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.05]'
                    }`}
                  >
                    <SiteIcon url={safeDestination} title={link.title} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-white transition-colors group-hover:text-crimson">
                          {link.title}
                        </span>
                        {isResurrected && (
                          <span
                            className={`shrink-0 rounded-full border px-1.5 py-0.2 text-[9px] font-medium ${
                              link.exactItemInactive
                                ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                                : 'border-crimson/35 bg-crimson/10 text-crimson'
                            }`}
                          >
                            {link.exactItemInactive ? 'Switched' : 'Successor'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                        <span className="truncate">
                          {link.exactItemInactive
                            ? `Switched to ${domainOf(link.successorUrl)}`
                            : isResurrected
                              ? domainOf(link.successorUrl)
                              : domainOf(link.url)}
                        </span>
                        <span>·</span>
                        <span className="shrink-0 tabular-nums text-zinc-500">
                          {timeAgo(link.lastChecked ?? link.addedAt)}
                        </span>
                        {isResurrected && link.confidenceScore != null && (
                          <>
                            <span>·</span>
                            <span className="shrink-0 font-medium tabular-nums text-emerald-400">
                              {link.confidenceScore}/100
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <Icon
                      name="external"
                      className="h-3 w-3 shrink-0 text-zinc-500 opacity-60 transition-opacity group-hover:opacity-100"
                    />
                  </button>
                );
              })
            )}
          </div>
        </motion.div>

        {/* Save Website Link Form */}
        <motion.form
          onSubmit={handleSaveLink}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, delay: 0.12, ease: EASE }}
          className="mt-3 space-y-2 rounded-xl border border-white/10 bg-panel/90 p-2.5 shadow-card"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
              <Icon name="plus" className="h-3.5 w-3.5 text-crimson" />
              <span>Save Website Link</span>
            </div>
            <span className="text-[10px] text-zinc-500">Auto-filled or enter URL</span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-obsidian px-2.5 py-1.5 focus-within:border-crimson/55 transition-colors">
              <Icon name="link" className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              <input
                type="url"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com"
                className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
              />
            </div>

            <div className="flex gap-1.5">
              <input
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="Website name (optional)"
                className="flex-1 rounded-lg border border-white/10 bg-obsidian px-2 py-1 text-xs text-white placeholder:text-zinc-500 focus:border-crimson/55 focus:outline-none transition-colors"
              />
              <select
                aria-label="Link category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className="rounded-lg border border-white/10 bg-obsidian px-2 py-1 text-xs text-zinc-300 outline-none focus:border-crimson/55"
              >
                <option value="Auto">Auto-Categorize</option>
                {LINK_CATEGORIES.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving || !urlInput.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-crimson px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-crimson-deep active:scale-[0.99] disabled:opacity-50"
          >
            <Icon name={saving ? 'refresh' : 'plus'} className={`h-3.5 w-3.5 ${saving ? 'animate-spin' : ''}`} />
            {saving ? 'Saving…' : 'Save & Check Website'}
          </button>
        </motion.form>

        {/* Full Dashboard Link */}
        <button
          type="button"
          onClick={handleOpenDashboard}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white active:scale-[0.99]"
        >
          <Icon name="external" className="h-3.5 w-3.5" />
          Open Full Dashboard
        </button>

        {/* Footer */}
        <div className="mt-3 flex items-center justify-between text-[10px] text-zinc-500">
          <span className="tabular-nums">{links.length} saved links in vault</span>
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-emerald-400" />
            {AUTO_SYNC_LABEL}
          </span>
        </div>

        <LeaveWarningModal
          compact
          targetUrl={pendingExternalUrl}
          onCancel={() => setPendingExternalUrl(null)}
          onConfirm={(verifiedUrl) => {
            setPendingExternalUrl(null);
            openExternalSafely(verifiedUrl);
          }}
        />

        <Toast toast={toast} />
      </div>
    </div>
  );
}
