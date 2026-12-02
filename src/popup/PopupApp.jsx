import { useCallback, useEffect, useRef, useState } from 'react';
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
        flash('Link saved — checking status');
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

  const filterTabs = [
    { id: 'all', label: 'All', count: links.length, tone: 'text-white' },
    { id: 'active', label: 'Active', count: activeCount, tone: 'text-emerald-400' },
    { id: 'resurrected', label: 'Moved', count: resurrectedCount, tone: 'text-sky-300' },
    { id: 'dead', label: 'Dead', count: deadCount, tone: 'text-rose-400' },
  ];

  return (
    <div className={`relative w-[392px] overflow-hidden bg-obsidian p-3.5 text-frost ${pendingExternalUrl ? 'min-h-[360px]' : ''} ${hasWallpaper ? 'lr-has-wallpaper lr-wallpaper-surface' : ''}`}>
      {/* Wallpaper layer rendered cleanly without blur */}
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
                ? 'bg-gradient-to-b from-white/45 via-white/35 to-white/55'
                : 'bg-gradient-to-b from-black/40 via-black/30 to-black/50'
            }`}
          />
        </div>
      )}

      <div className={`relative z-10 flex flex-col ${hasWallpaper ? 'lr-surface rounded-md p-2.5' : ''}`}>
        {/* Top utility header with inline monitoring switch */}
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2">
            <Logo size="sm" />
            <span className="font-mono text-[10px] tabular-nums text-zinc-500">v1.2.0</span>
          </div>

          <div
            className="flex items-center gap-2"
            title={monitoring ? 'Continuous 404 monitoring active' : 'Automatic monitoring paused'}
          >
            <span className="text-[11px] font-medium text-zinc-400">
              {monitoring ? 'Monitor on' : 'Paused'}
            </span>
            <Toggle on={monitoring} onChange={handleToggle} label="Toggle link monitoring" />
          </div>
        </div>

        {/* Interactive hairline segmented counters / filter bar */}
        <div className="grid grid-cols-4 divide-x divide-white/[0.08] border-b border-white/[0.08]">
          {filterTabs.map((tab) => {
            const active = listFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setListFilter((prev) => (prev === tab.id && tab.id !== 'all' ? 'all' : tab.id))}
                className={`relative flex flex-col items-start px-2.5 py-2 text-left transition-colors ${
                  active ? 'bg-white/[0.04]' : 'hover:bg-white/[0.02]'
                }`}
              >
                <span className="text-[11px] font-medium text-zinc-400">{tab.label}</span>
                <span className={`mt-0.5 text-base font-semibold tracking-tight tabular-nums ${tab.tone}`}>
                  <AnimatedNumber value={tab.count} />
                </span>
                {active && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-accent" />}
              </button>
            );
          })}
        </div>

        {/* Dense hairline-divided list */}
        <div className="max-h-[210px] divide-y divide-white/[0.06] overflow-y-auto">
          {displayList.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              {listFilter === 'dead'
                ? 'No permanently dead links found.'
                : listFilter === 'active'
                  ? 'No active links found.'
                  : listFilter === 'resurrected'
                    ? 'No verified successor links found.'
                    : 'No saved links yet.'}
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
                    className="flex cursor-not-allowed items-center gap-2.5 py-2 px-1 opacity-75 select-none"
                  >
                    <SiteIcon url={targetUrl} title={link.title} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-zinc-400 line-through decoration-zinc-600">
                        {link.title}
                      </div>
                      <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-zinc-500">
                        <span className="truncate">
                          {link.isLastKnownUrl && link.lastKnownUrl
                            ? `Last known (locked): ${domainOf(link.lastKnownUrl)}`
                            : link.unverifiedSuccessorUrl
                              ? `Unverified (locked): ${domainOf(link.unverifiedSuccessorUrl)}`
                              : domainOf(link.url)}
                        </span>
                        <span>·</span>
                        <span className="shrink-0 tabular-nums">
                          {timeAgo(link.lastChecked ?? link.addedAt)}
                        </span>
                      </div>
                    </div>
                    <Icon name="lock" className="h-3 w-3 shrink-0 text-rose-400/75" />
                  </div>
                );
              }

              return (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => handleOpenExternal(safeDestination)}
                  title={isResurrected ? `Open verified successor: ${safeDestination}` : `Open website: ${safeDestination}`}
                  className="group flex w-full items-center gap-2.5 py-2 px-1 text-left transition-colors hover:bg-white/[0.03]"
                >
                  <SiteIcon url={safeDestination} title={link.title} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-zinc-100 transition-colors group-hover:text-accent">
                        {link.title}
                      </span>
                      {isResurrected && (
                        <span className={`shrink-0 font-mono text-[10px] ${link.exactItemInactive ? 'text-amber-300' : 'text-sky-300'}`}>
                          {link.exactItemInactive ? 'switched' : 'moved'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-zinc-500">
                      <span className="truncate">
                        {isResurrected ? `→ ${domainOf(link.successorUrl)}` : domainOf(link.url)}
                      </span>
                      <span>·</span>
                      <span className="shrink-0 tabular-nums">
                        {timeAgo(link.lastChecked ?? link.addedAt)}
                      </span>
                      {isResurrected && link.confidenceScore != null && (
                        <>
                          <span>·</span>
                          <span className="shrink-0 text-emerald-400">
                            {link.confidenceScore}/100
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <Icon
                    name="external"
                    className="h-3 w-3 shrink-0 text-zinc-600 transition-colors group-hover:text-zinc-300"
                  />
                </button>
              );
            })
          )}
        </div>

        {/* Compact Save Form */}
        <form onSubmit={handleSaveLink} className="space-y-2 border-t border-white/[0.08] pt-3">
          <div className="flex items-center gap-2 rounded-md border border-white/10 bg-panel px-2.5 py-1.5 focus-within:border-accent">
            <Icon name="link" className="h-3 w-3 shrink-0 text-zinc-500" />
            <input
              type="url"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://example.com"
              className="w-full bg-transparent font-mono text-[11.5px] text-white placeholder:text-zinc-600 focus:outline-none"
            />
          </div>

          <div className="flex gap-1.5">
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="Title (optional)"
              className="min-w-0 flex-1 rounded-md border border-white/10 bg-panel px-2.5 py-1 text-xs text-white placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />
            <select
              aria-label="Link category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="rounded-md border border-white/10 bg-panel px-2 py-1 text-xs text-zinc-300 outline-none focus:border-accent"
            >
              <option value="Auto">Auto</option>
              {LINK_CATEGORIES.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={saving || !urlInput.trim()}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-deep disabled:opacity-50"
          >
            <Icon name={saving ? 'refresh' : 'plus'} className={`h-3.5 w-3.5 ${saving ? 'animate-spin' : ''}`} />
            {saving ? 'Saving…' : 'Save & Check Link'}
          </button>
        </form>

        {/* Full Dashboard Action Button */}
        <button
          type="button"
          onClick={handleOpenDashboard}
          className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-md border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:bg-white/[0.08] hover:text-white active:scale-[0.99]"
        >
          <Icon name="external" className="h-3.5 w-3.5" />
          <span>Open Full Dashboard</span>
        </button>

        {/* Footer Metadata */}
        <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2.5 font-mono text-[10px] tabular-nums text-zinc-500">
          <span>{links.length} saved links in vault</span>
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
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
