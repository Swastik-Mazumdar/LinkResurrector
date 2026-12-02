import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import StatCard from '../components/StatCard.jsx';
import SearchBar from '../components/SearchBar.jsx';
import LinkTable from './LinkTable.jsx';
import { countByStatus } from '../lib/format.js';
import { LINK_CATEGORIES } from '../services/linkService.js';

const EASE = [0.22, 1, 0.36, 1];

/**
 * Shared Links dashboard supporting overview, full catalog, and dead-only filters.
 */
export default function LinksView({
  links,
  filter = 'all',
  onDelete,
  onUpdateCategory,
  onOpenExternal,
  emptyTitle,
  emptyBody,
}) {
  const [query, setQuery] = useState('');
  const counts = countByStatus(links);

  const visible = useMemo(() => {
    const base = filter === 'dead' ? links.filter((l) => l.status === 'dead') : links;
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
  }, [links, filter, query]);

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

  return (
    <div className="space-y-6">
      {filter === 'overview' && (
        <motion.div
          initial="hidden"
          animate="show"
          variants={{
            hidden: {},
            show: { transition: { staggerChildren: 0.05 } },
          }}
          className="grid grid-cols-2 gap-4 lg:grid-cols-4"
        >
          <StatCard label="Total Saved" value={links.length} icon="layers" sub="monitored URLs" />
          <StatCard label="Active (200)" value={counts.active} icon="check" sub="verified reachable" />
          <StatCard label="Resurrected" value={counts.resurrected} icon="archive" sub="verified successors" />
          <StatCard label="Dead · 404s" value={counts.dead} icon="x-circle" sub="locked permanently dead" tone="danger" />
        </motion.div>
      )}

      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: EASE }}
      >
        <SearchBar value={query} onChange={setQuery} resultCount={visible.length} />
      </motion.div>

      {visible.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: EASE }}
          className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-panel/60 py-14 text-center"
        >
          <Icon name={filter === 'dead' ? 'shield' : 'link'} className="h-8 w-8 text-zinc-500" />
          <p className="mt-3 text-sm font-medium text-white">
            {query ? 'No links match your search' : emptyTitle}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {query ? 'Try a different keyword or clear the search bar.' : emptyBody}
          </p>
        </motion.div>
      ) : (
        <div className="space-y-6">
          {groupedByCategory.map(([category, groupLinks]) => (
            <div key={category} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-crimson" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    {category}
                  </h3>
                  <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-400">
                    {groupLinks.length}
                  </span>
                </div>
              </div>
              <LinkTable
                links={groupLinks}
                onDelete={onDelete}
                onUpdateCategory={onUpdateCategory}
                onOpenExternal={onOpenExternal}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
