import { motion } from 'framer-motion';
import Icon from './Icon.jsx';

const STYLES = {
  active: {
    label: 'Active',
    text: 'text-zinc-200',
    dot: 'bg-emerald-400',
  },
  checking: {
    label: 'Checking…',
    text: 'text-zinc-300',
    spinner: true,
  },
  resurrected: {
    label: 'Verified successor',
    text: 'text-sky-300',
    dot: 'bg-accent',
  },
  dead: {
    label: 'Dead',
    hint: 'No verified successor found — locked',
    text: 'text-zinc-500',
    lock: true,
  },
};

const PHASE_LABELS = {
  initializing: 'Initializing',
  checking_original: 'Checking original URL',
  retrieving_snapshots: 'Reading Wayback snapshots',
  analyzing_history: 'Analyzing history',
  extracting_evidence: 'Extracting evidence',
  discovering_successors: 'Discovering successors',
  investigating_generation: 'Tracing next generation',
  verifying_candidates: 'Verifying candidates',
};

export default function StatusBadge({ status, detail, exactItemInactive = false }) {
  if (exactItemInactive && status === 'resurrected') {
    return (
      <span
        title="Exact item or page is inactive — switched to live root website"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 whitespace-nowrap"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        <span>Site live</span>
      </span>
    );
  }

  const style = STYLES[status] ?? STYLES.checking;

  return (
    <span
      title={detail ? (PHASE_LABELS[detail] ?? detail) : style.hint}
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${style.text}`}
    >
      {style.spinner ? (
        <motion.span
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
          className="h-2.5 w-2.5 rounded-full border border-accent border-t-transparent"
        />
      ) : style.lock ? (
        <Icon name="lock" className="h-3 w-3 text-rose-400/80" />
      ) : (
        <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      )}
      <span>
        {status === 'checking' && detail ? (PHASE_LABELS[detail] ?? detail.replaceAll('_', ' ')) : style.label}
      </span>
    </span>
  );
}
