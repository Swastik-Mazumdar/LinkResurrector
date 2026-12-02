import { AnimatePresence, motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import SiteIcon from '../components/SiteIcon.jsx';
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
 * Refined link inventory table.
 * Live and verified successor links route clicks through the leave-extension guard.
 * Dead, last-known, and unverified successor URLs are locked against clicking,
 * selection, and copying.
 */
export default function LinkTable({ links, onDelete, onUpdateCategory, onOpenExternal }) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/10 bg-panel/90 shadow-card">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-white/10 bg-white/[0.03] text-[11px] uppercase tracking-wider text-zinc-400">
            <th className="px-4 py-3 font-medium">Link</th>
            <th className="px-4 py-3 font-medium">Status</th>
            <th className="px-4 py-3 font-medium">Last Checked</th>
            <th className="px-4 py-3 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          <AnimatePresence initial={false}>
            {links.map((link, index) => {
              const isDead = link.status === 'dead';
              const isResurrected = Boolean(!isDead && link.successorVerified && link.successorUrl);
              const destinationUrl = isResurrected ? link.successorUrl : link.url;
              const safeDestination = normalizeWhitelistUrl(destinationUrl);
              const savedAt = link.id?.startsWith('lr_seed_') ? null : link.addedAt;
              const savedDate = savedAt
                ? new Date(savedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
                : null;

              return (
                <motion.tr
                  key={link.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -16, transition: { duration: 0.16, ease: EASE } }}
                  transition={{
                    duration: 0.24,
                    ease: EASE,
                    delay: Math.min(index * 0.025, 0.22),
                  }}
                  className={`group border-b border-white/5 last:border-b-0 transition-colors duration-150 ${
                    link.status === 'checking' ? 'bg-crimson/[0.04]' : 'hover:bg-white/[0.025]'
                  }`}
                >
                  <td className="max-w-[390px] px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <SiteIcon url={destinationUrl} title={link.title} />
                      <div className="min-w-0 flex-1">
                        {isDead || !safeDestination ? (
                          <div
                            {...NO_COPY_HANDLERS}
                            title="Permanently Dead: locked against opening or copying"
                            className="inline-flex max-w-full cursor-not-allowed items-center gap-1.5 font-medium text-zinc-400 line-through select-none"
                          >
                            <Icon name="lock" className="h-3 w-3 shrink-0 text-zinc-500" />
                            <span className="truncate">{link.title}</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenExternal?.(safeDestination)}
                            title={isResurrected ? `Open verified successor: ${safeDestination}` : `Open website: ${safeDestination}`}
                            className="block max-w-full truncate text-left font-medium text-white transition-colors hover:text-crimson focus:outline-none"
                          >
                            {link.title}
                          </button>
                        )}

                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                          {isResurrected ? (
                            <div className="flex min-w-0 flex-col">
                              <span
                                className={`truncate font-medium ${
                                  link.exactItemInactive ? 'text-amber-300' : 'text-crimson'
                                }`}
                              >
                                {link.exactItemInactive
                                  ? `Switched to live site: ${shortenUrl(link.successorUrl)}`
                                  : `Moved to ${shortenUrl(link.successorUrl)}`}
                              </span>
                              <span
                                {...NO_COPY_HANDLERS}
                                className="inline-flex cursor-not-allowed items-center gap-1 truncate text-[10px] text-zinc-500 line-through select-none"
                              >
                                <Icon name="lock" className="h-2.5 w-2.5 shrink-0" />
                                From: {shortenUrl(link.url)}
                              </span>
                            </div>
                          ) : isDead && link.isLastKnownUrl && link.lastKnownUrl ? (
                            <span
                              {...NO_COPY_HANDLERS}
                              title="Last known address before shutdown (locked)"
                              className="inline-flex cursor-not-allowed items-center gap-1 truncate font-medium text-amber-300/90 select-none"
                            >
                              <Icon name="lock" className="h-3 w-3 shrink-0" />
                              <span>Last known (locked): {shortenUrl(link.lastKnownUrl)}</span>
                            </span>
                          ) : isDead && link.unverifiedSuccessorUrl ? (
                            <span
                              {...NO_COPY_HANDLERS}
                              title="Unverified candidate URL is locked against copying or opening"
                              className="inline-flex cursor-not-allowed items-center gap-1 truncate text-zinc-500 select-none"
                            >
                              <Icon name="lock" className="h-3 w-3 shrink-0" />
                              <span>Unverified candidate (locked): {shortenUrl(link.unverifiedSuccessorUrl)}</span>
                            </span>
                          ) : isDead ? (
                            <span
                              {...NO_COPY_HANDLERS}
                              title="Dead URL is locked against copying or opening"
                              className="inline-flex cursor-not-allowed items-center gap-1 truncate text-zinc-500 line-through select-none"
                            >
                              <Icon name="lock" className="h-3 w-3 shrink-0" />
                              <span>{shortenUrl(link.url)}</span>
                            </span>
                          ) : (
                            <span className="truncate">{shortenUrl(link.url)}</span>
                          )}

                          {onUpdateCategory ? (
                            <select
                              aria-label={`Category for ${link.title}`}
                              value={link.category || 'Uncategorized'}
                              onChange={(e) => onUpdateCategory(link.id, e.target.value)}
                              className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 outline-none transition-colors hover:border-white/20 focus:border-crimson/50"
                            >
                              {LINK_CATEGORIES.map((cat) => (
                                <option key={cat} value={cat} className="bg-panel text-white">
                                  {cat}
                                </option>
                              ))}
                            </select>
                          ) : link.category ? (
                            <span className="rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400">
                              {link.category}
                            </span>
                          ) : null}

                          {savedDate && (
                            <span
                              title={new Date(savedAt).toLocaleString()}
                              className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-500"
                            >
                              <Icon name="clock" className="h-2.5 w-2.5" />
                              {savedDate}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>

                  <td className="px-4 py-3.5">
                    <StatusBadge
                      status={link.status}
                      detail={link.lastPhase}
                      exactItemInactive={link.exactItemInactive}
                    />
                  </td>

                  <td className="px-4 py-3.5 text-xs tabular-nums text-zinc-400">
                    {link.status === 'checking' ? 'Now' : timeAgo(link.lastChecked)}
                  </td>

                  <td className="px-4 py-3.5 text-right">
                    <div className="flex items-center justify-end gap-1.5 opacity-80 transition-opacity group-hover:opacity-100">
                      {link.status !== 'checking' && !isDead && safeDestination && (
                        <button
                          type="button"
                          onClick={() => onOpenExternal?.(safeDestination)}
                          title={isResurrected ? 'Open verified successor' : 'Open saved website'}
                          aria-label={isResurrected ? `Open verified successor for ${link.title}` : `Open saved website: ${link.title}`}
                          className="rounded-md border border-white/10 p-1.5 text-zinc-400 transition-colors hover:border-white/25 hover:text-white active:scale-95"
                        >
                          <Icon name="external" className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDelete(link.id)}
                        aria-label={`Delete ${link.title}`}
                        className="rounded-md border border-white/10 p-1.5 text-zinc-400 transition-colors hover:border-crimson/50 hover:text-crimson active:scale-95"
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
    </div>
  );
}
