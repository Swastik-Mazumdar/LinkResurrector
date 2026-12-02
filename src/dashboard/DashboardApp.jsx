import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Sidebar from './Sidebar.jsx';
import LinksView from './LinksView.jsx';
import AboutView from './AboutView.jsx';
import ResurrectorView from './ResurrectorView.jsx';
import SettingsView from './SettingsView.jsx';
import Toast from '../components/Toast.jsx';
import Icon from '../components/Icon.jsx';
import LeaveWarningModal from '../components/LeaveWarningModal.jsx';
import {
  AUTO_SYNC_LABEL,
  checkAllLinks,
  deleteLink,
  getLinks,
  getSettings,
  isWhitelistedDestination,
  normalizeWhitelistUrl,
  updateLink,
} from '../services/linkService.js';
import { applyThemeToDocument, loadWallpaperMedia } from '../services/appearanceService.js';
import { countByStatus } from '../lib/format.js';

const VIEW_META = {
  overview: {
    title: 'Overview',
    subtitle: 'The health of your vault at a single glance.',
  },
  links: {
    title: 'All Links',
    subtitle: 'Everything you have saved, searchable and sortable.',
  },
  dead: {
    title: 'Permanently Dead',
    subtitle: 'No current successor could be verified for these URLs.',
  },
  resurrected: {
    title: 'Resurrected',
    subtitle: 'A current successor passed independent verification.',
  },
  about: {
    title: 'About',
    subtitle: '',
  },
  settings: {
    title: 'Settings',
    subtitle: '',
  },
  resurrector: {
    title: 'Link Resurrector',
    subtitle: 'Trace and verify the latest live destination for any broken or moved URL.',
  },
};

function getInitialView() {
  try {
    const hash = window.location.hash.replace('#', '');
    if (hash && VIEW_META[hash]) return hash;
  } catch {}
  return 'overview';
}

export default function DashboardApp() {
  const [view, setView] = useState(getInitialView);
  const [links, setLinks] = useState([]);
  const [theme, setThemeState] = useState('dark');
  const [leaveWhitelist, setLeaveWhitelist] = useState([]);
  const [pendingExternalUrl, setPendingExternalUrl] = useState(null);
  const [wallpaper, setWallpaper] = useState({ kind: 'none', mediaUrl: '', snapshotDataUrl: '' });
  const [toast, setToast] = useState(null);
  const [sweeping, setSweeping] = useState(false);
  const sweepLock = useRef(false);
  const objectUrlRef = useRef(null);

  const refreshAppearance = useCallback(async () => {
    try {
      const s = await getSettings();
      setThemeState(s.theme || 'dark');
      setLeaveWhitelist(Array.isArray(s.leaveWhitelist) ? s.leaveWhitelist : []);
      applyThemeToDocument(s.theme || 'dark');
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
    getLinks()
      .then(setLinks)
      .catch(() => {});
    refreshAppearance();
    return () => {
      if (objectUrlRef.current) {
        try { URL.revokeObjectURL(objectUrlRef.current); } catch {}
      }
    };
  }, [refreshAppearance]);

  // The background sweep and the popup write recovery results to storage.
  // Without this listener an open dashboard kept showing pre-check statuses
  // until a manual reload.
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return undefined;
    const onChanged = (changes, area) => {
      if (area === 'local') {
        if (Array.isArray(changes?.lr_links?.newValue)) {
          setLinks(changes.lr_links.newValue);
        }
        if (changes?.lr_settings?.newValue) {
          void refreshAppearance();
        }
      }
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [refreshAppearance]);

  const flash = useCallback((message, tone = 'default') => {
    setToast({ id: Date.now(), message, tone });
    setTimeout(() => setToast(null), 2400);
  }, []);

  /**
   * Autonomous sweep: every broken/unresolved link passes through
   * `checking` and lands on Resurrected (archive found) or Dead
   * Permanently (no archive). Updates stream in live via onUpdate.
   */
  const handleCheckAll = useCallback(async () => {
    if (sweepLock.current) return;
    sweepLock.current = true;
    setSweeping(true);
    try {
      await checkAllLinks({
        onUpdate: (updated) => {
          setLinks((prev) =>
            prev.map((link) => (link.id === updated.id ? updated : link))
          );
        },
      });
      const latest = await getLinks();
      setLinks(latest);
      const errored = latest.filter((link) => link.lastError);
      flash(
        errored.length
          ? `${errored.length} link${errored.length === 1 ? '' : 's'} could not complete — ${[...new Set(errored.map((link) => link.lastError.code))].join(', ')}`
          : 'Recovery checks complete — vault is up to date',
        errored.length ? 'danger' : 'default',
      );
    } catch {
      flash('Auto-check failed — try again', 'danger');
    } finally {
      sweepLock.current = false;
      setSweeping(false);
    }
  }, [flash]);

  const handleDelete = async (id) => {
    await deleteLink(id);
    setLinks(await getLinks());
    flash('Link deleted from vault', 'danger');
  };

  const handleCategoryUpdate = async (id, category) => {
    await updateLink(id, { category });
    setLinks(await getLinks());
  };

  const counts = countByStatus(links);
  const deadCount = counts.dead;
  const meta = VIEW_META[view] || VIEW_META.overview;
  const isAbout = view === 'about';
  const isResurrector = view === 'resurrector';
  const isSettings = view === 'settings';
  const hasWallpaper = wallpaper.kind !== 'none' && Boolean(wallpaper.mediaUrl || wallpaper.snapshotDataUrl);

  return (
    <div className={`relative flex h-screen overflow-hidden bg-obsidian text-frost ${hasWallpaper ? 'lr-has-wallpaper lr-wallpaper-surface' : ''}`}>
      {/* Wallpaper background layer (Image or Live Video) */}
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
            <img
              src={wallpaper.mediaUrl || wallpaper.snapshotDataUrl}
              alt=""
              className="h-full w-full object-cover"
            />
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

      <div className="relative z-10 flex h-full">
        <Sidebar view={view} onNavigate={setView} deadCount={deadCount} />
      </div>

      <main className="relative z-10 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-8 py-8">
          {/* View header */}
          <motion.header
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="mb-6 flex items-start justify-between"
          >
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-white">
                {meta.title}
              </h1>
              {meta.subtitle && <p className="mt-0.5 text-sm text-zinc-400">{meta.subtitle}</p>}
            </div>
            {!isAbout && !isResurrector && !isSettings && (
              <div className="flex items-center gap-2">
                {/* Auto-sync cadence indicator */}
                <span
                  title="The autonomous checker sweeps your vault in the background on this cadence"
                  className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-medium text-zinc-400 md:flex"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      sweeping
                        ? 'animate-pulse-dot bg-crimson'
                        : 'animate-pulse-dot bg-emerald-400'
                    }`}
                  />
                  {AUTO_SYNC_LABEL}
                </span>

                <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-medium tabular-nums text-zinc-400">
                  v1.2.0
                </span>
                <button
                  type="button"
                  onClick={handleCheckAll}
                  disabled={sweeping}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors active:scale-[0.98] disabled:cursor-not-allowed ${
                    sweeping
                      ? 'border border-crimson/50 bg-crimson/10 text-crimson'
                      : 'border border-crimson/40 bg-crimson/10 text-crimson hover:bg-crimson/20'
                  }`}
                >
                  <Icon
                    name={sweeping ? 'refresh' : 'bolt'}
                    className={`h-3.5 w-3.5 ${sweeping ? 'animate-spin' : ''}`}
                  />
                  {sweeping ? 'Auto-Checking…' : 'Check All Now'}
                </button>
              </div>
            )}
          </motion.header>

          {/* Smooth architectural view transitions */}
          <AnimatePresence mode="wait">
            <motion.div
              key={view}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              {isAbout ? (
                <AboutView />
              ) : isSettings ? (
                <SettingsView
                  links={links}
                  onFlash={flash}
                  onSettingsChange={refreshAppearance}
                  onVaultChange={setLinks}
                />
              ) : isResurrector ? (
                <ResurrectorView
                  onSaved={setLinks}
                  onOpenExternal={(rawUrl) => {
                    const normalized = normalizeWhitelistUrl(rawUrl);
                    if (!normalized) return;
                    if (isWhitelistedDestination(normalized, leaveWhitelist)) {
                      window.open(normalized, '_blank', 'noopener,noreferrer');
                      return;
                    }
                    setPendingExternalUrl(normalized);
                  }}
                />
              ) : (
                <LinksView
                  links={links}
                  filter={view}
                  showStats={view === 'overview'}
                  onDelete={handleDelete}
                  onUpdateCategory={handleCategoryUpdate}
                  onOpenExternal={(rawUrl) => {
                    const normalized = normalizeWhitelistUrl(rawUrl);
                    if (!normalized) return;
                    if (isWhitelistedDestination(normalized, leaveWhitelist)) {
                      window.open(normalized, '_blank', 'noopener,noreferrer');
                      return;
                    }
                    setPendingExternalUrl(normalized);
                  }}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <LeaveWarningModal
        targetUrl={pendingExternalUrl}
        onCancel={() => setPendingExternalUrl(null)}
        onConfirm={(verifiedUrl) => {
          setPendingExternalUrl(null);
          const safe = normalizeWhitelistUrl(verifiedUrl);
          if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
        }}
      />

      <Toast toast={toast} />
    </div>
  );
}
