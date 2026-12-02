import { motion } from 'framer-motion';
import Icon from './Icon.jsx';
import AnimatedNumber from './AnimatedNumber.jsx';

const EASE = [0.22, 1, 0.36, 1];

/**
 * Flush architectural metric cell used inside unified hairline summary strips.
 */
export default function StatCard({ label, value, icon, sub, tone = 'default' }) {
  const danger = tone === 'danger';

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 6 },
        show: { opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE } },
      }}
      className="flex flex-col justify-between px-4 py-3.5"
    >
      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
        {icon && (
          <Icon
            name={icon}
            className={`h-3.5 w-3.5 ${danger ? 'text-rose-400/80' : 'text-zinc-500'}`}
          />
        )}
        <span>{label}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-2.5">
        <span
          className={`text-2xl font-semibold tracking-tight tabular-nums ${
            danger ? 'text-rose-400' : 'text-white'
          }`}
        >
          <AnimatedNumber value={value} />
        </span>
        {sub && <span className="text-[11px] text-zinc-500">{sub}</span>}
      </div>
    </motion.div>
  );
}
