import { motion } from 'framer-motion';
import Icon from './Icon.jsx';

/**
 * Autonomous lifecycle status badges with calm editorial contrast.
 */
const STYLES = {
  active: {
    label: 'Active',
    wrap: 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300',
    dot: 'bg-emerald-400',
  },
  checking: {
    label: 'Auto-Checking…',
    wrap: 'border-crimson/35 bg-crimson/[0.08] text-crimson',
    spinner: true,
  },
  resurrected: {
    label: 'Verified successor',
    wrap: 'border-crimson/40 bg-crimson/10 text-crimson',
    dot: 'bg-crimson',
    archive: true,
  },
  dead: {
    label: 'Permanently Dead',
    hint: 'No verified successor was found',
    wrap: 'border-white/10 bg-white/[0.03] text-zinc-400',
    dot: 'bg-zinc-500',
    lock: true,
  },
};

const PHASE_LABELS = {
  initializing: 'Initializing',
  checking_original: 'Checking original URL',
  retrieving_snapshots: 'Retrieving Wayback snapshots',
  analyzing_history: 'Analyzing history',
  extracting_evidence: 'Extracting migration evidence',
  discovering_successors: 'Discovering successors',
  investigating_generation: 'Investigating next generation',
  verifying_candidates: 'Verifying candidates',
};

export default function StatusBadge({ status, detail, exactItemInactive = false }) {
  if (exactItemInactive && status === 'resurrected') {
    return (
      <span
        title="Exact item/page is inactive — switched to live root domain"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-amber-300 whitespace-nowrap"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        <span>Exact Inactive · Site Live</span>
        <Icon name="archive" className="w-3 h-3 text-amber-300" />
      </span>
    );
  }

  const style = STYLES[status] ?? STYLES.checking;

  return (
    <span
      title={detail ? (PHASE_LABELS[detail] ?? detail) : style.hint}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${style.wrap}`}
    >
      {style.spinner ? (
        <motion.span
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
          className="h-2.5 w-2.5 rounded-full border border-crimson border-t-transparent"
        />
      ) : (
        <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      )}
      <span>
        {status === 'checking' && detail ? (PHASE_LABELS[detail] ?? detail.replaceAll('_', ' ')) : style.label}
      </span>
      {style.archive && <Icon name="archive" className="w-3 h-3" />}
      {style.lock && <Icon name="lock" className="w-3 h-3 opacity-80" />}
    </span>
  );
}
