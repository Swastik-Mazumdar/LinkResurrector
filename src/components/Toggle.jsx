import { motion } from 'framer-motion';

const EASE = [0.22, 1, 0.36, 1];

/** Clean precision switch inspired by desktop utility controls. */
export default function Toggle({ on, onChange, label = 'Toggle monitoring' }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative flex h-[18px] w-[32px] shrink-0 items-center rounded-full px-[2px] transition-colors duration-200 ${
        on ? 'bg-accent' : 'bg-white/[0.16]'
      }`}
    >
      <motion.span
        animate={{ x: on ? 14 : 0 }}
        transition={{ duration: 0.18, ease: EASE }}
        className="h-[14px] w-[14px] rounded-full bg-white shadow-subtle"
      />
    </button>
  );
}
