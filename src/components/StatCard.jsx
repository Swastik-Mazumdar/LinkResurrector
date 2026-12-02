import { motion } from 'framer-motion';
import Icon from './Icon.jsx';
import AnimatedNumber from './AnimatedNumber.jsx';

const EASE = [0.22, 1, 0.36, 1];

/**
 * Summary stat card with restrained architectural borders and smooth ease-out elevation.
 */
export default function StatCard({ label, value, icon, sub, tone = 'default' }) {
  const danger = tone === 'danger';

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 10 },
        show: { opacity: 1, y: 0, transition: { duration: 0.28, ease: EASE } },
      }}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.2, ease: EASE }}
      className={`rounded-xl border bg-panel/90 p-4 shadow-card transition-colors ${
        danger ? 'border-crimson/35' : 'border-white/10'
      }`}
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
          {label}
        </span>
        <span
          className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
            danger
              ? 'border-crimson/30 bg-crimson/10 text-crimson'
              : 'border-white/10 bg-white/[0.04] text-zinc-400'
          }`}
        >
          <Icon name={icon} className="h-3.5 w-3.5" />
        </span>
      </div>
      <div
        className={`mt-2.5 text-3xl font-semibold tracking-tight tabular-nums ${
          danger ? 'text-crimson' : 'text-white'
        }`}
      >
        <AnimatedNumber value={value} />
      </div>
      {sub && <div className="mt-1 text-xs text-zinc-500">{sub}</div>}
    </motion.div>
  );
}
