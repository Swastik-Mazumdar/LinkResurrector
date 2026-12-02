import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import { getBackendHealth, resurrectUrl } from '../services/backend.js';
import {
  addLink,
  getLinks,
  LINK_CATEGORIES,
  normalizeWhitelistUrl,
  resultToLinkPatch,
  updateLink,
} from '../services/linkService.js';

const PHASE_LABELS = {
  initializing: 'Initializing recovery',
  checking_original: 'Step 1 · Checking original URL',
  retrieving_snapshots: 'Step 2 · Retrieving Wayback snapshots',
  analyzing_history: 'Step 2 · Analyzing historical content',
  extracting_evidence: 'Step 3 · Extracting migration evidence',
  discovering_successors: 'Step 3 · Discovering successors',
  investigating_generation: 'Step 3 · Investigating next generation',
  verifying_candidates: 'Step 3 · Verifying candidates',
  completed: 'Completed',
  no_successor: 'No verified successor',
  partial: 'Partially recovered',
};

const THREE_STEPS = [
  { id: 1, title: 'Live Check', phases: ['initializing', 'checking_original'] },
  { id: 2, title: 'Archive', phases: ['retrieving_snapshots', 'analyzing_history'] },
  { id: 3, title: 'Discovery', phases: ['extracting_evidence', 'discovering_successors', 'investigating_generation', 'verifying_candidates'] },
];

const EASE = [0.22, 1, 0.36, 1];

const NO_COPY_HANDLERS = {
  draggable: false,
  onCopy: (e) => e.preventDefault(),
  onCut: (e) => e.preventDefault(),
  onContextMenu: (e) => e.preventDefault(),
  onDragStart: (e) => e.preventDefault(),
  style: { userSelect: 'none', WebkitUserSelect: 'none' },
};

function getStepIndex(phase) {
  if (!phase) return -1;
  if (phase === 'completed' || phase === 'no_successor' || phase === 'partial') return THREE_STEPS.length;
  return THREE_STEPS.findIndex((s) => s.phases.includes(phase));
}

export default function ResurrectorView({ onSaved, onOpenExternal }) {
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState('Auto');
  const [health, setHealth] = useState(null);
  const [phase, setPhase] = useState(null);
  const [detail, setDetail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  useEffect(() => {
    getBackendHealth().then(setHealth).catch((reason) => setError(reason.message));
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setResult(null);
    setDetail('');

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
          setDetail(ev.detail ?? '');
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
      <form
        onSubmit={handleSubmit}
        className="lr-surface space-y-3 rounded-lg border border-white/[0.09] bg-panel p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="recovery-url" className="text-xs font-medium text-zinc-300">
            Target URL
          </label>
          <span className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-500" role="status">
            <span className={`h-1.5 w-1.5 rounded-full ${health?.ok ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
            {health?.ok
              ? `${health.runtime === 'daemon' ? 'Daemon ready' : health.runtime === 'native-messaging' ? 'Native helper ready' : 'Engine ready'}${health.searchCoverage === 'full' ? ' · full web search' : ''}`
              : 'Connecting…'}
          </span>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="recovery-url"
            type="url"
            required
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://old-domain.example/article"
            className="min-w-0 flex-1 rounded-md border border-white/10 bg-obsidian px-3 py-2 font-mono text-[13px] text-white outline-none transition-colors placeholder:text-zinc-600 focus:border-accent"
          />
          <select
            aria-label="Recovery result category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="rounded-md border border-white/10 bg-obsidian px-2.5 py-2 text-xs text-zinc-300 outline-none focus:border-accent"
          >
            <option value="Auto">Auto-Categorize</option>
            {LINK_CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <button
            type="submit"
            disabled={working}
            className="flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-accent-deep active:scale-[0.99] disabled:cursor-wait disabled:opacity-60"
          >
            <Icon name={working ? 'refresh' : 'activity'} className={`h-3.5 w-3.5 ${working ? 'animate-spin' : ''}`} />
            {working ? 'Investigating…' : 'Resurrect URL'}
          </button>
        </div>
      </form>

      {/* Inline 3-Step Track */}
      {(working || result) && (() => {
        const activeIdx = getStepIndex(working ? phase : (result?.status || 'completed'));
        return (
          <div className="grid grid-cols-1 divide-y divide-white/[0.08] border-b border-white/[0.08] pb-3 sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
            {THREE_STEPS.map((step, idx) => {
              const done = activeIdx > idx || (!working && result);
              const current = working && activeIdx === idx;
              return (
                <div key={step.id} className="flex items-center justify-between px-3 py-1.5 sm:py-0 sm:first:pl-0 sm:last:pr-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono text-[11px] text-zinc-500">0{step.id}</span>
                    <span className={`font-medium ${current ? 'text-white' : done ? 'text-zinc-200' : 'text-zinc-500'}`}>
                      {step.title}
                    </span>
                  </div>
                  {done ? (
                    <Icon name="check" className="h-3.5 w-3.5 text-emerald-400" />
                  ) : current ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse-dot" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-zinc-700" />
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {(working || error) && (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: EASE }}
          className="border-l-2 border-accent pl-3.5 py-1"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-white">
            {working && <span className="h-3 w-3 animate-spin rounded-full border border-accent border-t-transparent" />}
            {error ? 'Recovery could not run' : (PHASE_LABELS[phase] ?? phase ?? 'Initializing recovery')}
          </div>
          {detail && <p className="mt-0.5 break-words font-mono text-[11px] text-zinc-500">{detail}</p>}
          {error && <p className="mt-0.5 text-xs text-rose-400">{error}</p>}
        </motion.div>
      )}

      {/* Result Only — single flat section with zero extra cards below */}
      {!working && result && (
        <motion.section
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE }}
          className="lr-surface rounded-lg border border-white/[0.09] bg-panel p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
                <Icon
                  name={verified || originalLive ? 'check' : 'lock'}
                  className={`h-4 w-4 ${
                    verified || originalLive
                      ? 'text-emerald-400'
                      : finalResult?.isLastKnownUrl
                        ? 'text-amber-400'
                        : 'text-rose-400'
                  }`}
                />
                {verified
                  ? 'Verified successor'
                  : finalResult?.isLastKnownUrl
                    ? 'Last known URL before shutdown (Locked)'
                    : originalLive
                      ? 'Original URL is active'
                      : result.status === 'partial'
                        ? 'Unverified candidate (Locked)'
                        : 'No verified successor'}
              </div>

              <div>
                {originalLive && originalHref ? (
                  <button
                    type="button"
                    onClick={() => onOpenExternal?.(originalHref)}
                    className="inline-flex items-center gap-1.5 break-all text-left font-mono text-xs text-emerald-300 hover:underline focus:outline-none"
                  >
                    <span>Original: {originalHref}</span>
                    <Icon name="external" className="h-3 w-3 shrink-0" />
                  </button>
                ) : (
                  <span
                    {...NO_COPY_HANDLERS}
                    title="Original unreachable address is locked and cannot be copied or opened"
                    className="inline-flex max-w-full cursor-not-allowed items-center gap-1.5 break-all font-mono text-xs text-zinc-500 line-through select-none"
                  >
                    <Icon name="lock" className="h-3 w-3 shrink-0" />
                    <span>{result.originalUrl}</span>
                  </span>
                )}
              </div>

              {verified && verifiedHref ? (
                <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
                  <button
                    type="button"
                    onClick={() => onOpenExternal?.(verifiedHref)}
                    className="inline-flex items-center gap-1.5 break-all text-left font-mono text-[14px] font-medium text-sky-300 transition-colors hover:text-white focus:outline-none"
                  >
                    <span>{verifiedHref}</span>
                    <Icon name="external" className="h-3.5 w-3.5 shrink-0" />
                  </button>
                  <div className="font-mono text-[11px] tabular-nums text-zinc-400">
                    Confidence {finalResult.confidenceScore}/100 · {finalResult.pageRecovered ? 'matching page recovered' : 'domain verified'}
                  </div>
                </div>
              ) : finalResult?.isLastKnownUrl ? (
                <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
                  <div
                    {...NO_COPY_HANDLERS}
                    title="Last known URL is locked against opening or copying"
                    className="inline-flex max-w-full cursor-not-allowed items-center gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.05] px-3 py-2 font-mono text-xs text-amber-300 select-none"
                  >
                    <Icon name="lock" className="h-3.5 w-3.5 shrink-0" />
                    <span className="break-all">{finalResult.url}</span>
                  </div>
                  <div className="text-xs text-zinc-400">
                    Site permanently shut down · {finalResult.message ?? 'Last known address locked.'}
                  </div>
                </div>
              ) : result.finalResult?.url ? (
                <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
                  <div
                    {...NO_COPY_HANDLERS}
                    title="Unverified candidate is locked and cannot be copied or opened"
                    className="inline-flex max-w-full cursor-not-allowed items-center gap-2 rounded-md border border-white/[0.08] bg-white/[0.025] px-3 py-2 font-mono text-xs text-zinc-400 select-none"
                  >
                    <Icon name="lock" className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className="break-all tabular-nums">
                      {result.finalResult.url} ({result.finalResult.confidenceScore}/100)
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500">
                    Candidate did not reach verification threshold and stays locked.
                  </p>
                </div>
              ) : (
                <p className="border-t border-white/[0.08] pt-3 text-xs text-zinc-400">
                  {originalLive
                    ? 'The URL responded cleanly — no migration needed.'
                    : 'No verifiable active successor could be confirmed.'}
                </p>
              )}

              <div className="font-mono text-[11px] text-zinc-500">
                Status: {result.originalStatus?.reason ?? 'unknown'}
                {result.originalStatus?.httpStatus ? ` · HTTP ${result.originalStatus.httpStatus}` : ''}
              </div>
            </div>

            {openTargetHref && (
              <button
                type="button"
                onClick={() => onOpenExternal?.(openTargetHref)}
                className="flex shrink-0 items-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-accent-deep"
              >
                <span>Open Website</span>
                <Icon name="external" className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </motion.section>
      )}
    </div>
  );
}
