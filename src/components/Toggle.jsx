import { motion } from 'framer-motion';

const EASE = [0.22, 1, 0.36, 1];

/** Smooth ease-out pill switch. */
export default function Toggle({ on, onChange, label = 'Toggle monitoring' }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative flex h-6 w-11 shrink-0 items-center rounded-full border px-[3px] transition-colors duration-200 active:scale-95 ${
        on
          ? 'border-crimson/60 bg-crimson/20'
          : 'border-white/15 bg-white/[0.04]'
      }`}
    >
      <motion.span
        animate={{ x: on ? 20 : 0 }}
        transition={{ duration: 0.22, ease: EASE }}
        className={`h-4 w-4 rounded-full shadow-soft ${
          on ? 'bg-crimson' : 'bg-zinc-500'
        }`}
      />
    </button>
  );
}
