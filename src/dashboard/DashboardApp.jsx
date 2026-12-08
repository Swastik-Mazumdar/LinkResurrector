import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import Sidebar, { NAV_ITEMS } from './Sidebar.jsx';
import Logo from '../components/Logo.jsx';
import LinksView from './LinksView.jsx';
import AboutView from './AboutView.jsx';
import ResurrectorView from './ResurrectorView.jsx';
import SettingsView from './SettingsView.jsx';
import Toast from '../components/Toast.jsx';
import Icon from '../components/Icon.jsx';
import LiquidSurface from '../components/LiquidSurface.jsx';
import LeaveWarningModal from '../components/LeaveWarningModal.jsx';
import DeleteConfirmModal from '../components/DeleteConfirmModal.jsx';
import {
  AUTO_SYNC_LABEL,
  checkAllLinks,
  deleteLink,
  getAutoCheckLabel,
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
    subtitle: 'Health and recovery state of your saved links',
  },
  links: {
    title: 'Saved Links',
    subtitle: 'All monitored URLs organized by category',
  },
  dead: {
    title: 'Dead · 404s',
    subtitle: 'Unreachable links locked until a live migration verifies',
  },
  resurrected: {
    title: 'Resurrected',
    subtitle: 'Verified successor destinations found across migrations',
  },
  about: {
    title: 'About',
    subtitle: '',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Appearance, trusted exit whitelist, and local engine status',
  },
  resurrector: {
    title: 'Resurrector',
    subtitle: 'Trace and verify the live destination for any broken or moved URL',
  },
};

const EASE = [0.22, 1, 0.36, 1];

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
  const [pendingDeleteLink, setPendingDeleteLink] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [autoCheckLabel, setAutoCheckLabel] = useState(AUTO_SYNC_LABEL);
  const [wallpaper, setWallpaper] = useState({ kind: 'none', mediaUrl: '', snapshotDataUrl: '' });
  const [toast, setToast] = useState(null);
  const [sweeping, setSweeping] = useState(false);
  const sweepLock = useRef(false);
  const objectUrlRef = useRef(null);

  const refreshAppearance = useCallback(async () => {
    try {
      const s = await getSettings();
      setThemeState(s.theme || 'dark');
      setAutoCheckLabel(getAutoCheckLabel(s.checkCadence));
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

  const handleOpenExternal = useCallback((rawUrl) => {
    const normalized = normalizeWhitelistUrl(rawUrl);
    if (!normalized) return;
    if (isWhitelistedDestination(normalized, leaveWhitelist)) {
      window.open(normalized, '_blank', 'noopener,noreferrer');
      return;
    }
    setPendingExternalUrl(normalized);
  }, [leaveWhitelist]);

  const handleCheckAll = useCallback(async () => {
    if (sweepLock.current) return;
    sweepLock.current = true;
    setSweeping(true);
    try {
      await checkAllLinks({
        onBatchUpdate: (updatedLinks) => {
          setLinks(updatedLinks);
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

  const handleDelete = (id) => {
    const target = links.find((l) => l.id === id);
    if (target) setPendingDeleteLink(target);
  };

  const confirmDelete = async (id) => {
    setPendingDeleteLink(null);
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

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const match = NAV_ITEMS.find((item) => item.shortcut === e.key);
      if (match) {
        e.preventDefault();
        setView(match.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const meta = VIEW_META[view] || VIEW_META.overview;
  const isAbout = view === 'about';
  const isResurrector = view === 'resurrector';
  const isSettings = view === 'settings';
  const hasWallpaper = wallpaper.kind !== 'none' && Boolean(wallpaper.mediaUrl || wallpaper.snapshotDataUrl);

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`relative flex h-screen flex-col overflow-hidden bg-obsidian text-frost md:flex-row ${
          hasWallpaper ? 'lr-has-wallpaper lr-wallpaper-surface' : 'lr-ambient-canvas'
        }`}
      >
      {/* Wallpaper background layer rendered natively without blur */}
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
            className="absolute inset-0 transition-colors duration-300"
            style={{ backgroundColor: 'var(--lr-wallpaper-dim, rgba(6, 7, 10, 0.48))' }}
          />
        </div>
      )}

      <div className="relative z-10 flex shrink-0">
        <Sidebar
          view={view}
          onNavigate={setView}
          deadCount={deadCount}
          autoCheckLabel={autoCheckLabel}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        />
      </div>

      {/* Compact mobile liquid-glass navigation bar */}
      <div className="relative z-10 flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-2.5 backdrop-blur-xl md:hidden">
        <Logo size="sm" showWordmark={false} />
        <nav aria-label="Mobile dashboard navigation" className="flex items-center gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                title={item.label}
                aria-current={active ? 'page' : undefined}
                className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] transition-colors ${
                  active ? 'bg-white/[0.10] font-medium text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon name={item.icon} className={`h-3.5 w-3.5 ${active ? 'text-accent' : ''}`} />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <main className="relative z-10 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-5 py-6 md:px-8 md:py-7">
          {/* Liquid-glass top command header */}
          <LiquidSurface as="header" className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-3.5">
            <div>
              <h1 className="text-[19px] font-semibold tracking-[-0.025em] text-white">
                {meta.title}
              </h1>
              {meta.subtitle && (
                <p className="mt-0.5 text-[12.5px] text-zinc-400">{meta.subtitle}</p>
              )}
            </div>

            {!isAbout && !isResurrector && !isSettings && (
              <div className="flex items-center gap-4">
                <span
                  title="Background vault check cadence"
                  className="hidden items-center gap-2 font-mono text-[11px] text-zinc-400 sm:flex"
                >
                  <span>{autoCheckLabel}</span>
                  <span className="text-zinc-600">·</span>
                  <span>v1.3.0</span>
                </span>

                <button
                  type="button"
                  onClick={handleCheckAll}
                  disabled={sweeping}
                  className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all duration-150 active:scale-[0.97] disabled:cursor-not-allowed ${
                    sweeping
                      ? 'border-accent/50 bg-accent/15 text-sky-300'
                      : 'lr-glass-subtle text-zinc-100 hover:border-white/25 hover:bg-white/[0.1] hover:text-white'
                  }`}
                >
                  <Icon
                    name={sweeping ? 'refresh' : 'bolt'}
                    className={`h-3.5 w-3.5 ${sweeping ? 'animate-spin text-accent' : 'text-accent'}`}
                  />
                  {sweeping ? 'Checking…' : 'Check All Now'}
                </button>
              </div>
            )}
          </LiquidSurface>

          {/* Smooth content transition */}
          <AnimatePresence mode="wait">
            <motion.div
              key={view}
              initial={{ opacity: 0, y: 6, filter: 'blur(3px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
              transition={{ duration: 0.2, ease: EASE }}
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
                  onOpenExternal={handleOpenExternal}
                />
              ) : (
                <LinksView
                  links={links}
                  filter={view}
                  showStats={view === 'overview'}
                  onDelete={handleDelete}
                  onUpdateCategory={handleCategoryUpdate}
                  onOpenExternal={handleOpenExternal}
                  onNavigate={setView}
                  emptyTitle={view === 'dead' ? 'No permanently dead links' : 'No saved links yet'}
                  emptyBody={
                    view === 'dead'
                      ? 'Dead or unverified 404 entries appear here when detected.'
                      : 'Save bookmarks from the extension popup or investigate any URL in Resurrector.'
                  }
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

      <DeleteConfirmModal
        link={pendingDeleteLink}
        onCancel={() => setPendingDeleteLink(null)}
        onConfirm={confirmDelete}
      />

      <Toast toast={toast} />
    </div>
    </MotionConfig>
  );
}
