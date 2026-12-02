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
 * Clean hairline-structured vault views supporting Overview, Saved Links, and Dead · 404s.
 */
export default function LinksView({
  links,
  filter = 'all',
  onDelete,
  onUpdateCategory,
  onOpenExternal,
  emptyTitle = 'No links saved',
  emptyBody = 'Use the popup or Resurrector to add links to your vault.',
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
            show: { transition: { staggerChildren: 0.04 } },
          }}
          className="lr-surface grid grid-cols-2 divide-y divide-white/[0.08] border-b border-white/[0.08] sm:grid-cols-4 sm:divide-y-0 sm:divide-x rounded-md"
        >
          <StatCard label="Total saved" value={links.length} icon="layers" sub="monitored" />
          <StatCard label="Active" value={counts.active} icon="check" sub="reachable" />
          <StatCard label="Resurrected" value={counts.resurrected} icon="archive" sub="verified" />
          <StatCard label="Dead · 404s" value={counts.dead} icon="lock" sub="locked" tone="danger" />
        </motion.div>
      )}

      <SearchBar value={query} onChange={setQuery} resultCount={visible.length} />

      {visible.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: EASE }}
          className="flex flex-col items-center justify-center py-16 text-center"
        >
          <Icon name={filter === 'dead' ? 'shield' : 'link'} className="h-6 w-6 text-zinc-600" />
          <p className="mt-3 text-sm font-medium text-zinc-200">
            {query ? 'No links match your search' : emptyTitle}
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            {query ? 'Try another domain, title keyword, or clear your filter.' : emptyBody}
          </p>
        </motion.div>
      ) : (
        <div className="space-y-7">
          {groupedByCategory.map(([category, groupLinks]) => (
            <section key={category}>
              <div className="mb-1 flex items-baseline justify-between border-b border-white/[0.08] pb-2">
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
    </div>
  );
}
