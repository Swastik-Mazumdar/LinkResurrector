import { AnimatePresence, motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import SiteIcon from '../components/SiteIcon.jsx';
import LiquidSurface from '../components/LiquidSurface.jsx';
import { shortenUrl, timeAgo } from '../lib/format.js';
import { LINK_CATEGORIES, normalizeWhitelistUrl } from '../services/linkService.js';

const EASE = [0.22, 1, 0.36, 1];

const NO_COPY_HANDLERS = {
  draggable: false,
  onCopy: (e) => e.preventDefault(),
  onCut: (e) => e.preventDefault(),
  onContextMenu: (e) => e.preventDefault(),
  onDragStart: (e) => e.preventDefault(),
  style: { userSelect: 'none', WebkitUserSelect: 'none' },
};

/**
 * Flat architectural link ledger without outer card chrome.
 * Live and verified successor rows route clicks through the leave-extension guard.
 * Dead, last-known, and unverified URLs stay strictly non-clickable and non-copyable.
 */
export default function LinkTable({ links, onDelete, onUpdateCategory, onOpenExternal }) {
  return (
    <LiquidSurface className="overflow-x-auto rounded-2xl">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-white/[0.08] bg-white/[0.02] text-[11px] font-medium text-zinc-400">
            <th className="px-4 py-2.5 font-medium">Destination</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-3 py-2.5 font-medium">Category</th>
            <th className="px-3 py-2.5 font-medium">Checked</th>
            <th className="px-4 py-2.5 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          <AnimatePresence initial={false}>
            {links.map((link, index) => {
              const isDead = link.status === 'dead';
              const isResurrected = Boolean(!isDead && link.successorVerified && link.successorUrl);
              const destinationUrl = isResurrected ? link.successorUrl : link.url;
              const safeDestination = normalizeWhitelistUrl(destinationUrl);
              const savedAt = link.id?.startsWith('lr_seed_') ? null : link.addedAt;
              const savedDate = savedAt
                ? new Date(savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                : null;

              return (
                <motion.tr
                  key={link.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.14, ease: EASE } }}
                  transition={{
                    duration: 0.2,
                    ease: EASE,
                    delay: Math.min(index * 0.02, 0.16),
                  }}
                  className={`group transition-colors duration-150 ${
                    link.status === 'checking' ? 'bg-accent/[0.04]' : 'hover:bg-white/[0.025]'
                  }`}
                >
                  <td className="max-w-[380px] px-3 py-3">
                    <div className="flex items-start gap-2.5">
                      <div className="pt-0.5">
                        <SiteIcon url={destinationUrl} title={link.title} />
                      </div>
                      <div className="min-w-0 flex-1">
                        {isDead || !safeDestination ? (
                          <div
                            {...NO_COPY_HANDLERS}
                            title="Permanently Dead: locked against opening or copying"
                            className="inline-flex max-w-full cursor-not-allowed items-center gap-1.5 font-medium text-zinc-400 select-none"
                          >
                            <Icon name="lock" className="h-3 w-3 shrink-0 text-rose-400/75" />
                            <span className="truncate line-through decoration-zinc-600">{link.title}</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenExternal?.(safeDestination)}
                            title={isResurrected ? `Open verified successor: ${safeDestination}` : `Open website: ${safeDestination}`}
                            className="block max-w-full truncate text-left font-medium text-zinc-100 transition-colors hover:text-accent focus:outline-none"
                          >
                            {link.title}
                          </button>
                        )}

                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11.5px] text-zinc-500">
                          {isResurrected ? (
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className={`truncate ${link.exactItemInactive ? 'text-amber-300' : 'text-sky-300'}`}>
                                → {shortenUrl(link.successorUrl, 52)}
                              </span>
                              <span
                                {...NO_COPY_HANDLERS}
                                className="inline-flex cursor-not-allowed items-center gap-1 truncate text-[11px] text-zinc-600 line-through select-none"
                              >
                                <Icon name="lock" className="h-2.5 w-2.5 shrink-0" />
                                {shortenUrl(link.url, 46)}
                              </span>
                            </div>
                          ) : isDead && link.isLastKnownUrl && link.lastKnownUrl ? (
                            <span
                              {...NO_COPY_HANDLERS}
                              title="Last known address before shutdown (locked)"
                              className="inline-flex cursor-not-allowed items-center gap-1 truncate text-amber-300/80 select-none"
                            >
                              <Icon name="lock" className="h-3 w-3 shrink-0" />
                              <span>Last known: {shortenUrl(link.lastKnownUrl, 44)}</span>
                            </span>
                          ) : isDead && link.unverifiedSuccessorUrl ? (
                            <span
                              {...NO_COPY_HANDLERS}
                              title="Unverified candidate URL is locked against copying or opening"
                              className="inline-flex cursor-not-allowed items-center gap-1 truncate text-zinc-500 select-none"
                            >
                              <Icon name="lock" className="h-3 w-3 shrink-0" />
                              <span>Unverified: {shortenUrl(link.unverifiedSuccessorUrl, 44)}</span>
                            </span>
                          ) : isDead ? (
                            <span
                              {...NO_COPY_HANDLERS}
                              title="Dead URL is locked against copying or opening"
                              className="inline-flex cursor-not-allowed items-center gap-1 truncate text-zinc-500 line-through select-none"
                            >
                              <Icon name="lock" className="h-3 w-3 shrink-0" />
                              <span>{shortenUrl(link.url, 48)}</span>
                            </span>
                          ) : (
                            <span className="truncate">{shortenUrl(link.url, 52)}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>

                  <td className="px-3 py-3 align-middle">
                    <StatusBadge
                      status={link.status}
                      detail={link.lastPhase}
                      exactItemInactive={link.exactItemInactive}
                    />
                  </td>

                  <td className="px-3 py-3 align-middle">
                    {onUpdateCategory ? (
                      <select
                        aria-label={`Category for ${link.title}`}
                        value={link.category || 'Uncategorized'}
                        onChange={(e) => onUpdateCategory(link.id, e.target.value)}
                        className="rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-zinc-400 outline-none transition-colors hover:border-white/15 hover:text-zinc-200 focus:border-accent/60"
                      >
                        {LINK_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat} className="bg-panel text-white">
                            {cat}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-xs text-zinc-400">{link.category || 'Uncategorized'}</span>
                    )}
                  </td>

                  <td className="px-3 py-3 align-middle font-mono text-[11px] tabular-nums text-zinc-500 whitespace-nowrap">
                    <div>{link.status === 'checking' ? 'now' : timeAgo(link.lastChecked)}</div>
                    {savedDate && (
                      <div className="text-[10px] text-zinc-600" title={new Date(savedAt).toLocaleString()}>
                        saved {savedDate}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3 text-right align-middle">
                    <div className="flex items-center justify-end gap-1 opacity-75 transition-opacity group-hover:opacity-100">
                      {link.status !== 'checking' && !isDead && safeDestination && (
                        <button
                          type="button"
                          onClick={() => onOpenExternal?.(safeDestination)}
                          title={isResurrected ? 'Open verified successor' : 'Open saved website'}
                          aria-label={isResurrected ? `Open verified successor for ${link.title}` : `Open saved website: ${link.title}`}
                          className="rounded-lg p-1.5 text-zinc-400 transition-all duration-150 hover:bg-white/[0.08] hover:text-white active:scale-[0.95]"
                        >
                          <Icon name="external" className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDelete(link.id)}
                        aria-label={`Delete ${link.title}`}
                        title="Delete link"
                        className="rounded-lg p-1.5 text-zinc-500 transition-all duration-150 hover:bg-rose-500/15 hover:text-rose-400 active:scale-[0.95]"
                      >
                        <Icon name="trash" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </motion.tr>
              );
            })}
          </AnimatePresence>
        </tbody>
      </table>
    </LiquidSurface>
  );
}
