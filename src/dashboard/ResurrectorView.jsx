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
    <div className="space-y-5">
      <motion.form
        onSubmit={handleSubmit}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: EASE }}
        className="rounded-2xl border border-white/10 bg-panel/90 p-5 shadow-card"
      >
        <label htmlFor="recovery-url" className="block text-sm font-medium text-white">
          URL to investigate
        </label>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            id="recovery-url"
            type="url"
            required
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://old-domain.example/article"
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-obsidian px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-zinc-500 focus:border-crimson/60"
          />
          <button
            type="submit"
            disabled={working}
            className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-crimson px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-crimson-deep active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
          >
            <Icon name={working ? 'refresh' : 'activity'} className={`h-4 w-4 ${working ? 'animate-spin' : ''}`} />
            {working ? 'Investigating…' : 'Resurrect URL'}
          </button>
        </div>

        <label className="mt-3 flex items-center justify-between gap-3 text-xs text-zinc-500">
          Save result under
          <select
            aria-label="Recovery result category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="rounded-lg border border-white/10 bg-obsidian px-2.5 py-1.5 text-xs text-white outline-none focus:border-crimson/50"
          >
            <option value="Auto">Auto-Categorize</option>
            {LINK_CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500" role="status">
          <div className="flex items-center gap-2">
            <span className={`h-1.5 w-1.5 rounded-full ${health?.ok ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
            {health?.ok
              ? `${health.runtime === 'daemon' ? 'Daemon connected' : health.runtime === 'native-messaging' ? 'Native helper connected' : 'Engine ready'}${health.searchCoverage === 'full' ? ' · Full web search' : ''}`
              : 'Connecting…'}
          </div>
        </div>
      </motion.form>

      {/* Live 3-Step Resurrection Stepper */}
      {(working || result) && (() => {
        const activeIdx = getStepIndex(working ? phase : (result?.status || 'completed'));
        return (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            {THREE_STEPS.map((step, idx) => {
              const done = activeIdx > idx || (!working && result);
              const current = working && activeIdx === idx;
              return (
                <div
                  key={step.id}
                  className={`rounded-xl border px-3.5 py-2.5 text-xs transition-colors duration-200 ${
                    current
                      ? 'border-crimson/50 bg-crimson/10 text-white'
                      : done
                        ? 'border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-300'
                        : 'border-white/10 bg-panel/80 text-zinc-500'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider">
                    <span>Step {step.id} of {THREE_STEPS.length}</span>
                    {done ? (
                      <Icon name="check" className="h-3 w-3 text-emerald-400" />
                    ) : current ? (
                      <span className="h-2 w-2 animate-pulse-dot rounded-full bg-crimson" />
                    ) : null}
                  </div>
                  <div className="mt-1 font-medium text-white">{step.title}</div>
                </div>
              );
            })}
          </div>
        );
      })()}

      {(working || error) && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE }}
          className="rounded-xl border border-crimson/25 bg-crimson/[0.06] p-4"
        >
          <div className="flex items-center gap-2 text-sm font-medium text-white">
            {working && <span className="h-3.5 w-3.5 animate-spin rounded-full border border-crimson border-t-transparent" />}
            {error ? 'Recovery could not run' : (PHASE_LABELS[phase] ?? phase ?? 'Initializing recovery')}
          </div>
          {detail && <p className="mt-1 break-words text-xs text-zinc-400">{detail}</p>}
          {error && <p className="mt-1 text-xs text-crimson">{error}</p>}
        </motion.div>
      )}

      {/* Single Result Card Only (No migration chain or auxiliary cards below) */}
      {!working && result && (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.26, ease: EASE }}
          className={`rounded-2xl border bg-panel/90 p-6 shadow-card ${
            verified || originalLive ? 'border-emerald-500/30' : 'border-crimson/35'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Icon
                  name={verified || originalLive ? 'check' : 'lock'}
                  className={`h-4 w-4 ${
                    verified || originalLive
                      ? 'text-emerald-400'
                      : finalResult?.isLastKnownUrl
                        ? 'text-amber-400'
                        : 'text-crimson'
                  }`}
                />
                {verified
                  ? 'Latest verified successor'
                  : finalResult?.isLastKnownUrl
                    ? 'Last known URL before shutdown (Locked)'
                    : originalLive
                      ? 'Original URL is live'
                      : result.status === 'partial'
                        ? 'Unverified candidate (Locked)'
                        : 'No verified successor'}
              </div>

              <div className="mt-3">
                {originalLive && originalHref ? (
                  <button
                    type="button"
                    onClick={() => onOpenExternal?.(originalHref)}
                    className="inline-flex items-center gap-1.5 break-all text-left text-xs text-emerald-300 hover:underline focus:outline-none"
                  >
                    <span>Original: {originalHref}</span>
                    <Icon name="external" className="h-3 w-3 shrink-0" />
                  </button>
                ) : (
                  <span
                    {...NO_COPY_HANDLERS}
                    title="Original unreachable address is locked and cannot be copied or opened"
                    className="inline-flex max-w-full cursor-not-allowed items-center gap-1.5 break-all text-xs text-zinc-500 line-through select-none"
                  >
                    <Icon name="lock" className="h-3 w-3 shrink-0" />
                    <span>Original: {result.originalUrl}</span>
                  </span>
                )}
              </div>

              {verified && verifiedHref ? (
                <div className="mt-3 space-y-2">
                  <button
                    type="button"
                    onClick={() => onOpenExternal?.(verifiedHref)}
                    className="inline-flex items-center gap-1.5 break-all text-left text-base font-semibold text-crimson transition-colors hover:text-white focus:outline-none"
                  >
                    <span>{verifiedHref}</span>
                    <Icon name="external" className="h-4 w-4 shrink-0" />
                  </button>
                  <div className="text-xs tabular-nums text-zinc-400">
                    Heuristic confidence: {finalResult.confidenceScore}/100 · {finalResult.pageRecovered ? 'matching page recovered' : 'website identified; exact page not confirmed'}
                  </div>
                </div>
              ) : finalResult?.isLastKnownUrl ? (
                <div className="mt-3 space-y-2">
                  <div
                    {...NO_COPY_HANDLERS}
                    title="Last known URL is locked against opening or copying"
                    className="inline-flex max-w-full cursor-not-allowed items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3.5 py-2.5 text-sm font-medium text-amber-300 select-none"
                  >
                    <Icon name="lock" className="h-4 w-4 shrink-0" />
                    <span className="break-all">{finalResult.url}</span>
                  </div>
                  <div className="text-xs text-zinc-400">
                    Site permanently shut down · {finalResult.message ?? 'Last known address tracked before shutdown (locked).'}
                  </div>
                </div>
              ) : result.finalResult?.url ? (
                <div className="mt-3 space-y-2">
                  <div
                    {...NO_COPY_HANDLERS}
                    title="Unverified candidate is locked and cannot be copied or opened"
                    className="inline-flex max-w-full cursor-not-allowed items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-zinc-400 select-none"
                  >
                    <Icon name="lock" className="h-4 w-4 shrink-0 text-zinc-500" />
                    <span className="break-all tabular-nums">
                      Unverified candidate (locked): {result.finalResult.url} ({result.finalResult.confidenceScore}/100)
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500">
                    Unverified links stay locked and cannot be opened or copied.
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-sm text-zinc-400">
                  {originalLive
                    ? 'The submitted URL is responding; no resurrection was needed.'
                    : 'The available evidence did not establish a current legitimate successor.'}
                </p>
              )}

              <div className="mt-3 text-xs text-zinc-500">
                Original status: {result.originalStatus?.reason ?? 'unknown'}
                {result.originalStatus?.httpStatus ? ` · HTTP ${result.originalStatus.httpStatus}` : ''}
              </div>
            </div>

            {openTargetHref && (
              <button
                type="button"
                onClick={() => onOpenExternal?.(openTargetHref)}
                className="flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 active:scale-[0.98]"
              >
                <Icon name="external" className="h-3.5 w-3.5" />
                Open Website
              </button>
            )}
          </div>
        </motion.section>
      )}
    </div>
  );
}
