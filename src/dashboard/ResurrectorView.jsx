import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import LiquidSurface from '../components/LiquidSurface.jsx';
import { resurrectUrl } from '../services/backend.js';
import {
  addLink,
  getLinks,
  LINK_CATEGORIES,
  normalizeWhitelistUrl,
  resultToLinkPatch,
  updateLink,
} from '../services/linkService.js';

const PHASE_PROGRESS = {
  initializing: 10,
  checking_original: 24,
  retrieving_snapshots: 42,
  analyzing_history: 56,
  extracting_evidence: 68,
  discovering_successors: 80,
  investigating_generation: 88,
  verifying_candidates: 94,
  completed: 100,
  no_successor: 100,
  partial: 100,
};

const EASE = [0.22, 1, 0.36, 1];

const NO_COPY_HANDLERS = {
  draggable: false,
  onCopy: (e) => e.preventDefault(),
  onCut: (e) => e.preventDefault(),
  onContextMenu: (e) => e.preventDefault(),
  onDragStart: (e) => e.preventDefault(),
  style: { userSelect: 'none', WebkitUserSelect: 'none' },
};

function getOverallProgress(phase) {
  return PHASE_PROGRESS[phase] ?? 18;
}

export default function ResurrectorView({ onSaved, onOpenExternal }) {
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState('Auto');
  const [phase, setPhase] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setResult(null);

    const normalizedInput = normalizeWhitelistUrl(url);
    if (!normalizedInput) {
      setError('Enter a valid public http:// or https:// URL without credentials.');
      return;
    }

    setPhase('initializing');
    setWorking(true);
    try {
      const recovery = await resurrectUrl(normalizedInput, {
        onProgress: (ev) => {
          setPhase(ev.phase ?? 'investigating');
        },
      });
      setResult(recovery);

      const links = await getLinks();
      const existing = links.find((link) => link.url === recovery.originalUrl || link.url === normalizedInput);
      const link = existing ?? (await addLink({ url: recovery.originalUrl, title: recovery.originalUrl, category, status: 'checking' })).link;
      await updateLink(link.id, resultToLinkPatch(recovery));
      onSaved?.(await getLinks());
    } catch (reason) {
      setError(reason.message ?? 'Recovery could not be completed.');
    } finally {
      setWorking(false);
    }
  }

  const finalResult = result?.finalResult;
  const verified = Boolean(finalResult?.verified && finalResult?.url);
  const verifiedHref = verified ? normalizeWhitelistUrl(finalResult.url) : null;
  const originalLive = Boolean(result?.status === 'completed' && result?.originalStatus?.reachable && !finalResult);
  const originalHref = originalLive ? normalizeWhitelistUrl(result?.originalUrl) : null;
  const openTargetHref = verifiedHref || originalHref;

  return (
    <div className="space-y-6">
      <LiquidSurface
        as="form"
        onSubmit={handleSubmit}
        className="space-y-3 rounded-2xl p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="recovery-url" className="text-xs font-medium text-zinc-300">
            Target URL
          </label>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="recovery-url"
            type="url"
            required
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://old-domain.example/article"
            className="lr-input-box lr-glass-subtle min-w-0 flex-1 rounded-full px-4 py-2 font-mono text-[13px] text-white outline-none transition-colors placeholder:text-zinc-500 focus:border-accent/60"
          />
          <select
            aria-label="Recovery result category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="lr-input-box lr-glass-subtle rounded-full px-3.5 py-2 text-xs text-zinc-200 outline-none focus:border-accent/60"
          >
            <option value="Auto" className="bg-panel text-white">Auto-Categorize</option>
            {LINK_CATEGORIES.map((item) => <option key={item} value={item} className="bg-panel text-white">{item}</option>)}
          </select>
          <button
            type="submit"
            disabled={working}
            className="flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-accent px-5 py-2 text-xs font-medium text-white transition-all duration-150 hover:bg-accent-deep active:scale-[0.97] disabled:cursor-wait disabled:opacity-60"
          >
            <Icon name={working ? 'refresh' : 'activity'} className={`h-3.5 w-3.5 ${working ? 'animate-spin' : ''}`} />
            {working ? 'Investigating…' : 'Resurrect URL'}
          </button>
        </div>
      </LiquidSurface>

      {/* Unified Box: Full-Border Loading Screen → Smooth Transition to Result */}
      {(working || error || result) && (() => {
        const pct = working ? getOverallProgress(phase) : 100;
        const statusTone = error
          ? 'border-rose-500/35'
          : working
            ? 'border-white/[0.06]'
            : verified
              ? 'border-sky-400/35'
              : originalLive
                ? 'border-emerald-400/35'
                : finalResult?.isLastKnownUrl
                  ? 'border-amber-400/35'
                  : 'border-rose-400/30';

        return (
          <motion.section
            initial={{ opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.25, ease: EASE }}
            className="rounded-2xl"
          >
            <LiquidSurface
              className={`relative flex min-h-[calc(100vh-230px)] flex-col justify-center overflow-hidden rounded-2xl border p-8 !shadow-none transition-colors duration-500 sm:p-10 ${statusTone}`}
            >
              {/* Full-Perimeter Animated Border Loader */}
              <AnimatePresence>
                {working && (
                  <motion.svg
                    key="border-loader"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.35, ease: EASE }}
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    <rect
                      x="1.5"
                      y="1.5"
                      width="calc(100% - 3px)"
                      height="calc(100% - 3px)"
                      rx="15"
                      ry="15"
                      fill="none"
                      stroke="rgba(255,255,255,0.08)"
                      strokeWidth="3"
                    />
                    <motion.rect
                      x="1.5"
                      y="1.5"
                      width="calc(100% - 3px)"
                      height="calc(100% - 3px)"
                      rx="15"
                      ry="15"
                      fill="none"
                      stroke="rgb(var(--lr-accent-rgb))"
                      strokeWidth="3"
                      strokeLinecap="round"
                      pathLength="100"
                      strokeDasharray="100"
                      initial={{ strokeDashoffset: 100 }}
                      animate={{ strokeDashoffset: 100 - pct }}
                      transition={{ duration: 0.45, ease: EASE }}
                    />
                    <motion.rect
                      x="1.5"
                      y="1.5"
                      width="calc(100% - 3px)"
                      height="calc(100% - 3px)"
                      rx="15"
                      ry="15"
                      fill="none"
                      stroke="rgba(255,255,255,0.55)"
                      strokeWidth="3"
                      strokeLinecap="round"
                      pathLength="100"
                      strokeDasharray="16 84"
                      animate={{ strokeDashoffset: [100, 0] }}
                      transition={{ duration: 1.8, ease: 'linear', repeat: Infinity }}
                    />
                  </motion.svg>
                )}
              </AnimatePresence>

              <AnimatePresence mode="wait">
                {working ? (
                  <motion.div
                    key="loading-state"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.22, ease: EASE }}
                    className="flex flex-col items-center justify-center text-center"
                  >
                    <span className="font-mono text-4xl font-semibold tabular-nums tracking-tight text-white">
                      {pct}%
                    </span>
                  </motion.div>
                ) : error ? (
                  <motion.div
                    key="error-state"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.28, ease: EASE }}
                    className="text-center"
                  >
                    <div className="text-sm font-medium text-white">Recovery could not run</div>
                    <p className="mt-1.5 text-xs text-rose-400">{error}</p>
                  </motion.div>
                ) : (
                  <motion.div
                    key="result-state"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.32, ease: EASE }}
                    className="flex w-full flex-1 flex-col justify-between gap-8"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex items-center gap-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                          <Icon
                            name={verified || originalLive ? 'check' : 'lock'}
                            className={`h-6 w-6 shrink-0 sm:h-7 sm:w-7 ${
                              verified || originalLive
                                ? 'text-emerald-400'
                                : finalResult?.isLastKnownUrl
                                  ? 'text-amber-400'
                                  : 'text-rose-400'
                            }`}
                          />
                          <span>
                            {verified
                              ? 'Migrated — Verified successor'
                              : finalResult?.isLastKnownUrl
                                ? 'Shut down — Last known URL (Locked)'
                                : originalLive
                                  ? 'Exists — Original URL is active'
                                  : result.status === 'partial'
                                    ? 'Unverified candidate (Locked)'
                                    : 'Shut down — No verified successor'}
                          </span>
                        </div>

                        <div className="pt-1">
                          {originalLive && originalHref ? (
                            <button
                              type="button"
                              onClick={() => onOpenExternal?.(originalHref)}
                              className="inline-flex items-center gap-2 break-all text-left font-mono text-sm text-emerald-300 hover:underline focus:outline-none sm:text-base"
                            >
                              <span>Original: {originalHref}</span>
                              <Icon name="external" className="h-4 w-4 shrink-0" />
                            </button>
                          ) : (
                            <span
                              {...NO_COPY_HANDLERS}
                              title="Original unreachable address is locked and cannot be copied or opened"
                              className="inline-flex max-w-full cursor-not-allowed items-center gap-2 break-all font-mono text-sm text-zinc-400 line-through select-none sm:text-base"
                            >
                              <Icon name="lock" className="h-4 w-4 shrink-0" />
                              <span>{result.originalUrl}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {openTargetHref && (
                        <button
                          type="button"
                          onClick={() => onOpenExternal?.(openTargetHref)}
                          className="flex shrink-0 items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-white transition-all duration-150 hover:bg-accent-deep active:scale-[0.97]"
                        >
                          <span>Open Website</span>
                          <Icon name="external" className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-center border-y border-white/[0.08] py-8">
                      {verified && verifiedHref ? (
                        <div className="space-y-3">
                          <button
                            type="button"
                            onClick={() => onOpenExternal?.(verifiedHref)}
                            className="inline-flex items-center gap-3 break-all text-left font-mono text-xl font-semibold text-sky-300 transition-colors hover:text-white focus:outline-none sm:text-2xl"
                          >
                            <span>{verifiedHref}</span>
                            <Icon name="external" className="h-5 w-5 shrink-0" />
                          </button>
                          <div className="font-mono text-sm tabular-nums text-zinc-300">
                            Confidence {finalResult.confidenceScore}/100 · {finalResult.pageRecovered ? 'matching page recovered' : 'domain verified'}
                          </div>
                        </div>
                      ) : finalResult?.isLastKnownUrl ? (
                        <div className="space-y-4">
                          <div
                            {...NO_COPY_HANDLERS}
                            title="Last known URL is locked against opening or copying"
                            className="inline-flex max-w-full cursor-not-allowed items-center gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-5 py-3.5 font-mono text-lg font-medium text-amber-300 select-none sm:text-2xl"
                          >
                            <Icon name="lock" className="h-5 w-5 shrink-0" />
                            <span className="break-all">{finalResult.url}</span>
                          </div>
                          <div className="text-sm leading-relaxed text-zinc-300 sm:text-base">
                            Site permanently shut down · {finalResult.message ?? 'Last known address locked.'}
                          </div>
                        </div>
                      ) : result.finalResult?.url ? (
                        <div className="space-y-3">
                          <div
                            {...NO_COPY_HANDLERS}
                            title="Unverified candidate is locked and cannot be copied or opened"
                            className="inline-flex max-w-full cursor-not-allowed items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] px-5 py-3.5 font-mono text-lg text-zinc-300 select-none sm:text-xl"
                          >
                            <Icon name="lock" className="h-5 w-5 shrink-0 text-zinc-400" />
                            <span className="break-all tabular-nums">
                              {result.finalResult.url} ({result.finalResult.confidenceScore}/100)
                            </span>
                          </div>
                          <p className="text-sm text-zinc-400 sm:text-base">
                            Candidate did not reach verification threshold and stays locked.
                          </p>
                        </div>
                      ) : (
                        <p className="text-base text-zinc-300 sm:text-lg">
                          {originalLive
                            ? 'The URL responded cleanly — no migration needed.'
                            : 'No verifiable active successor could be confirmed.'}
                        </p>
                      )}
                    </div>

                    <div className="font-mono text-xs text-zinc-400 sm:text-sm">
                      Status: {result.originalStatus?.reason ?? 'unknown'}
                      {result.originalStatus?.httpStatus ? ` · HTTP ${result.originalStatus.httpStatus}` : ''}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </LiquidSurface>
          </motion.section>
        );
      })()}
    </div>
  );
}
