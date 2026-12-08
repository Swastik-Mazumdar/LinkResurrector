import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import StatCard from '../components/StatCard.jsx';
import SearchBar from '../components/SearchBar.jsx';
import LiquidSurface from '../components/LiquidSurface.jsx';
import LinkTable from './LinkTable.jsx';
import { countByStatus, domainOf, timeAgo } from '../lib/format.js';
import { LINK_CATEGORIES } from '../services/linkService.js';

const EASE = [0.22, 1, 0.36, 1];

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'resurrected', label: 'Verified' },
  { id: 'dead', label: 'Dead' },
];

function IntegrityGauge({ counts, total, size = 112 }) {
  const stroke = size > 120 ? 11 : 9;
  const radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;

  const healthyCount = counts.active + counts.resurrected;
  const integrityPct = total > 0 ? Math.round((healthyCount / total) * 100) : null;

  const activeLen = total > 0 ? (counts.active / total) * circ : 0;
  const resLen = total > 0 ? (counts.resurrected / total) * circ : 0;
  const deadLen = total > 0 ? (counts.dead / total) * circ : 0;

  return (
    <div
      className="relative flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.07)"
          strokeWidth={stroke}
        />
        {activeLen > 0 && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#34d399"
            strokeWidth={stroke}
            strokeLinecap="round"
            initial={{ strokeDasharray: `0 ${circ}` }}
            animate={{ strokeDasharray: `${Math.max(0, activeLen - 2)} ${circ}` }}
            transition={{ duration: 0.55, ease: EASE }}
            strokeDashoffset={0}
          />
        )}
        {resLen > 0 && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgb(var(--lr-accent-rgb))"
            strokeWidth={stroke}
            strokeLinecap="round"
            initial={{ strokeDasharray: `0 ${circ}` }}
            animate={{ strokeDasharray: `${Math.max(0, resLen - 2)} ${circ}` }}
            transition={{ duration: 0.55, ease: EASE, delay: 0.05 }}
            strokeDashoffset={-activeLen}
          />
        )}
        {deadLen > 0 && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#fb7185"
            strokeWidth={stroke}
            strokeLinecap="round"
            initial={{ strokeDasharray: `0 ${circ}` }}
            animate={{ strokeDasharray: `${Math.max(0, deadLen - 2)} ${circ}` }}
            transition={{ duration: 0.55, ease: EASE, delay: 0.1 }}
            strokeDashoffset={-(activeLen + resLen)}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[20px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-white">
          {integrityPct === null ? '—' : `${integrityPct}%`}
        </span>
        <span className="mt-1 text-[10px] font-medium text-zinc-400">
          {integrityPct === null ? 'Empty' : 'Reachable'}
        </span>
      </div>
    </div>
  );
}

/**
 * Advanced vault views supporting Overview telemetry, Saved Links, and Dead · 404s.
 */
export default function LinksView({
  links,
  filter = 'all',
  onDelete,
  onUpdateCategory,
  onOpenExternal,
  onNavigate,
  emptyTitle = 'No links saved',
  emptyBody = 'Use the popup or Resurrector to add links to your vault.',
}) {
  const [query, setQuery] = useState('');
  const [statusSlice, setStatusSlice] = useState('all');
  const [integrityExpanded, setIntegrityExpanded] = useState(false);
  const counts = countByStatus(links);

  useEffect(() => {
    if (!integrityExpanded) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setIntegrityExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [integrityExpanded]);

  const visible = useMemo(() => {
    let base = filter === 'dead' ? links.filter((l) => l.status === 'dead') : links;
    if (filter !== 'dead' && statusSlice !== 'all') {
      base = base.filter((l) => l.status === statusSlice);
    }
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (l) =>
        l.title.toLowerCase().includes(q) ||
        l.url.toLowerCase().includes(q) ||
        l.status.toLowerCase().includes(q) ||
        (l.category && l.category.toLowerCase().includes(q)) ||
        (l.successorUrl && l.successorUrl.toLowerCase().includes(q))
    );
  }, [links, filter, statusSlice, query]);

  const groupedByCategory = useMemo(() => {
    const map = new Map();
    for (const link of visible) {
      const cat = link.category || 'Uncategorized';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(link);
    }
    const order = [...LINK_CATEGORIES];
    return Array.from(map.entries()).sort((a, b) => {
      const idxA = order.indexOf(a[0]);
      const idxB = order.indexOf(b[0]);
      if (idxA === -1 && idxB === -1) return a[0].localeCompare(b[0]);
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });
  }, [visible]);

  const allCategories = useMemo(() => {
    const map = new Map();
    for (const link of links) {
      const cat = link.category || 'Uncategorized';
      if (!map.has(cat)) map.set(cat, { name: cat, total: 0, active: 0, resurrected: 0, dead: 0 });
      const entry = map.get(cat);
      entry.total += 1;
      if (link.status === 'active') entry.active += 1;
      else if (link.status === 'resurrected') entry.resurrected += 1;
      else if (link.status === 'dead') entry.dead += 1;
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [links]);

  const topCategories = useMemo(
    () => allCategories.slice(0, 4).map((c) => [c.name, c.total]),
    [allCategories]
  );

  const topDomains = useMemo(() => {
    const map = new Map();
    for (const link of links) {
      const host = domainOf(link.successorUrl || link.url);
      if (!host) continue;
      map.set(host, (map.get(host) || 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [links]);

  const recentMigrations = useMemo(
    () => links.filter((l) => l.status === 'resurrected' && l.successorUrl).slice(0, 5),
    [links]
  );

  return (
    <div className="space-y-5">
      {filter === 'overview' && (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
          {/* Left Hero Telemetry Panel: Integrity Gauge (click to expand full-screen) */}
          <motion.div
            layoutId="lr-vault-integrity-card"
            transition={{ type: 'spring', stiffness: 220, damping: 26, mass: 0.9 }}
            onClick={() => setIntegrityExpanded(true)}
            role="button"
            tabIndex={0}
            aria-label="Expand Vault Integrity statistics"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIntegrityExpanded(true);
              }
            }}
            className="cursor-pointer lg:col-span-5"
          >
            <LiquidSurface tilt className="flex h-full flex-col justify-between rounded-2xl p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[13.5px] font-semibold text-white">Vault Integrity</h2>
                <p className="mt-0.5 text-xs text-zinc-400">Click to expand full statistics</p>
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate('resurrector');
                  }}
                  className="lr-glass-subtle rounded-full px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white"
                >
                  Trace URL →
                </button>
              )}
            </div>

            <div className="my-4 flex items-center gap-5">
              <IntegrityGauge counts={counts} total={links.length} />

              <div className="min-w-0 flex-1 space-y-2.5">
                {[
                  { id: 'active', label: 'Active', count: counts.active, dot: 'bg-emerald-400' },
                  { id: 'resurrected', label: 'Verified', count: counts.resurrected, dot: 'bg-accent' },
                  { id: 'dead', label: 'Dead · 404s', count: counts.dead, dot: 'bg-rose-400' },
                ].map((row) => {
                  const pct = links.length > 0 ? Math.round((row.count / links.length) * 100) : 0;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setStatusSlice((prev) => (prev === row.id ? 'all' : row.id));
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs transition-colors ${
                        statusSlice === row.id ? 'bg-white/[0.08] text-white' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="flex items-center gap-2 text-zinc-300">
                        <span className={`h-1.5 w-1.5 rounded-full ${row.dot}`} />
                        <span>{row.label}</span>
                      </span>
                      <span className="font-mono text-[11.5px] tabular-nums text-zinc-400">
                        {row.count} <span className="text-zinc-600">({pct}%)</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category distribution micro-bars */}
            <div className="border-t border-white/[0.06] pt-3">
              <div className="mb-2 flex items-center justify-between text-[11px] text-zinc-400">
                <span>Top categories</span>
                <span className="font-mono tabular-nums text-zinc-500">{topCategories.length} active</span>
              </div>
              {topCategories.length === 0 ? (
                <p className="text-[11px] text-zinc-500">Categories appear once links are saved</p>
              ) : (
                <div className="space-y-1.5">
                  {topCategories.map(([cat, count]) => (
                    <div key={cat} className="flex items-center gap-2.5 text-[11px]">
                      <span className="w-24 truncate text-zinc-300">{cat}</span>
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-accent/80"
                          style={{ width: `${Math.max(6, (count / links.length) * 100)}%` }}
                        />
                      </div>
                      <span className="w-6 text-right font-mono tabular-nums text-zinc-500">{count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            </LiquidSurface>
          </motion.div>

          {/* Right Telemetry Stack: 2x2 Interactive Metric Matrix */}
          <div className="grid grid-cols-2 gap-3.5 lg:col-span-7">
            <StatCard
              label="Total saved"
              value={links.length}
              sub="monitored in vault"
              active={statusSlice === 'all'}
              onClick={() => setStatusSlice('all')}
            />
            <StatCard
              label="Active"
              value={counts.active}
              sub="reachable live URLs"
              tone="ok"
              active={statusSlice === 'active'}
              onClick={() => setStatusSlice((p) => (p === 'active' ? 'all' : 'active'))}
            />
            <StatCard
              label="Resurrected"
              value={counts.resurrected}
              sub="verified successors"
              tone="accent"
              active={statusSlice === 'resurrected'}
              onClick={() => setStatusSlice((p) => (p === 'resurrected' ? 'all' : 'resurrected'))}
            />
            <StatCard
              label="Dead · 404s"
              value={counts.dead}
              sub="locked entries"
              tone="danger"
              active={statusSlice === 'dead'}
              onClick={() => setStatusSlice((p) => (p === 'dead' ? 'all' : 'dead'))}
            />
          </div>
        </div>
      )}

      {/* Search + Fluid Pill Filter Strip */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="flex-1">
          <SearchBar value={query} onChange={setQuery} resultCount={visible.length} />
        </div>
        {filter !== 'dead' && (
          <div className="lr-glass-subtle flex items-center gap-1 rounded-full p-1">
            {STATUS_FILTERS.map((tab) => {
              const active = statusSlice === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusSlice(tab.id)}
                  className={`relative rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="lr-vault-filter"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full border border-white/[0.14] bg-white/[0.09]"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {visible.length === 0 ? (
        <LiquidSurface className="flex flex-col items-center justify-center rounded-2xl py-14 text-center">
          <div className="lr-glass-subtle flex h-11 w-11 items-center justify-center rounded-2xl">
            <Icon name={filter === 'dead' ? 'shield' : 'link'} className="h-5 w-5 text-zinc-300" />
          </div>
          <p className="mt-3.5 text-sm font-medium text-zinc-100">
            {query || statusSlice !== 'all' ? 'No links match your filter' : emptyTitle}
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-400">
            {query || statusSlice !== 'all'
              ? 'Try another domain, keyword, or reset the status filter'
              : emptyBody}
          </p>
          {onNavigate && !query && statusSlice === 'all' && filter !== 'dead' && (
            <button
              type="button"
              onClick={() => onNavigate('resurrector')}
              className="mt-4 rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-white transition-all duration-150 hover:bg-accent-deep active:scale-[0.97]"
            >
              Investigate a URL
            </button>
          )}
        </LiquidSurface>
      ) : (
        <div className="space-y-6">
          {groupedByCategory.map(([category, groupLinks]) => (
            <section key={category} className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-[13px] font-semibold tracking-tight text-zinc-200">
                  {category}
                </h3>
                <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                  {groupLinks.length}
                </span>
              </div>
              <LinkTable
                links={groupLinks}
                onDelete={onDelete}
                onUpdateCategory={onUpdateCategory}
                onOpenExternal={onOpenExternal}
              />
            </section>
          ))}
        </div>
      )}

      {/* Full-Screen Shared-Element Vault Integrity Expansion (portaled to document.body so fixed inset-0 covers the entire viewport) */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {integrityExpanded && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setIntegrityExpanded(false)}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md sm:p-8"
            >
              <motion.div
                layoutId="lr-vault-integrity-card"
                transition={{ type: 'spring', stiffness: 240, damping: 28, mass: 0.85 }}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="Vault Integrity full statistics"
                className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-y-auto rounded-3xl border border-white/[0.12] bg-[#111318]/[0.96] p-6 !shadow-none backdrop-blur-2xl"
              >
                <div className="flex items-start justify-between gap-6 border-b border-white/[0.08] pb-6">
                  <div>
                    <h2 className="text-lg font-medium tracking-[-0.02em] text-white">
                      Vault Integrity
                    </h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      Reachability, category breakdown, and domain distribution
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIntegrityExpanded(false)}
                    aria-label="Close full statistics"
                    className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                  >
                    <span>Close</span>
                    <kbd className="font-mono text-[10px] text-zinc-400">Esc</kbd>
                  </button>
                </div>

                {/* Hero Telemetry Row — symmetric 2-column grid matching bottom row */}
                <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="flex items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6">
                    <IntegrityGauge counts={counts} total={links.length} size={152} />
                  </div>
                  <div className="grid grid-cols-2 divide-x divide-y divide-white/[0.08] overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.02]">
                    <div className="flex flex-col justify-center p-6">
                      <div className="text-xs text-zinc-400">Total saved</div>
                      <div className="mt-2 text-2xl font-medium tabular-nums text-white">{links.length}</div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-500">All links</div>
                    </div>
                    <div className="flex flex-col justify-center p-6">
                      <div className="text-xs text-zinc-400">Active</div>
                      <div className="mt-2 text-2xl font-medium tabular-nums text-emerald-400">{counts.active}</div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-500">
                        {links.length > 0 ? `${Math.round((counts.active / links.length) * 100)}% live` : '0%'}
                      </div>
                    </div>
                    <div className="flex flex-col justify-center p-6">
                      <div className="text-xs text-zinc-400">Migrated</div>
                      <div className="mt-2 text-2xl font-medium tabular-nums text-sky-300">{counts.resurrected}</div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-500">
                        {links.length > 0 ? `${Math.round((counts.resurrected / links.length) * 100)}% recovered` : '0%'}
                      </div>
                    </div>
                    <div className="flex flex-col justify-center p-6">
                      <div className="text-xs text-zinc-400">Dead</div>
                      <div className="mt-2 text-2xl font-medium tabular-nums text-rose-400">{counts.dead}</div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-500">
                        {links.length > 0 ? `${Math.round((counts.dead / links.length) * 100)}% locked` : '0%'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Detailed Breakdown: Categories + Domains */}
                <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6">
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-[13px] font-medium text-white">Categories</h3>
                    <span className="font-mono text-[11px] text-zinc-500">{allCategories.length} total</span>
                  </div>
                  {allCategories.length === 0 ? (
                    <p className="text-xs text-zinc-500">No categories recorded yet</p>
                  ) : (
                    <div className="space-y-3">
                      {allCategories.map((cat) => (
                        <div key={cat.name} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-200">{cat.name}</span>
                            <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                              {cat.total} ({Math.round((cat.total / links.length) * 100)}%)
                            </span>
                          </div>
                          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                            {cat.active > 0 && (
                              <div className="bg-emerald-400" style={{ width: `${(cat.active / cat.total) * 100}%` }} />
                            )}
                            {cat.resurrected > 0 && (
                              <div className="bg-accent" style={{ width: `${(cat.resurrected / cat.total) * 100}%` }} />
                            )}
                            {cat.dead > 0 && (
                              <div className="bg-rose-400" style={{ width: `${(cat.dead / cat.total) * 100}%` }} />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6">
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-[13px] font-medium text-white">Top domains</h3>
                    <span className="font-mono text-[11px] text-zinc-500">{topDomains.length} hosts</span>
                  </div>
                  {topDomains.length === 0 ? (
                    <p className="text-xs text-zinc-500">Domains appear once links are saved</p>
                  ) : (
                    <div className="space-y-2">
                      {topDomains.map(([host, count]) => (
                        <div key={host} className="flex items-center justify-between text-xs">
                          <span className="truncate font-mono text-zinc-300">{host}</span>
                          <span className="font-mono text-[11px] tabular-nums text-zinc-500">{count}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {recentMigrations.length > 0 && (
                    <div className="mt-4 border-t border-white/[0.08] pt-3">
                      <div className="mb-2 text-[11px] font-medium text-zinc-400">Recent migrations</div>
                      <div className="space-y-1.5">
                        {recentMigrations.map((m) => (
                          <div key={m.id} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="truncate text-sky-300">{m.title}</span>
                            <span className="shrink-0 font-mono text-zinc-500">{timeAgo(m.lastChecked)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>,
      document.body
      )}
    </div>
  );
}
