import { motion } from 'framer-motion';

const SIZES = {
  sm: { badge: 24, text: 'text-[13px]' },
  md: { badge: 28, text: 'text-[14px]' },
  lg: { badge: 36, text: 'text-[18px]' },
  xl: { badge: 56, text: 'text-[26px]' },
};

const EASE = [0.23, 1, 0.32, 1];

export default function Logo({ size = 'md', showWordmark = true, glow = false }) {
  const s = SIZES[size] || SIZES.md;

  return (
    <div className="flex items-center gap-2.5 select-none">
      <motion.div
        whileHover={{ scale: 1.03 }}
        whileTap={{ scale: 0.96 }}
        transition={{ duration: 0.16, ease: EASE }}
        className="shrink-0"
        style={
          glow
            ? { filter: 'drop-shadow(0 12px 24px rgba(0, 0, 0, 0.38))' }
            : undefined
        }
      >
        <svg
          width={s.badge}
          height={s.badge}
          viewBox="0 0 256 256"
          fill="none"
          role="img"
          aria-label="LinkResurrector logo"
        >
          <rect x="12" y="12" width="232" height="232" rx="56" fill="#0C0E12" />
          <rect
            x="13"
            y="13"
            width="230"
            height="230"
            rx="55"
            stroke="#FFFFFF"
            strokeOpacity="0.16"
            strokeWidth="2"
          />
          <path
            d="M70 158V98C70 82.536 82.536 70 98 70H150V96H98C96.895 96 96 96.895 96 98V158H70Z"
            fill="#F4F6FA"
          />
          <path
            d="M186 98V158C186 173.464 173.464 186 158 186H106V160H158C159.105 160 160 159.105 160 158V98H186Z"
            fill="#F4F6FA"
          />
          <path
            d="M104 152L152 104"
            stroke="rgb(var(--lr-accent-rgb))"
            strokeWidth="24"
            strokeLinecap="round"
          />
        </svg>
      </motion.div>

      {showWordmark && (
        <span className={`tracking-tight leading-none ${s.text}`}>
          <span className="font-semibold text-white">LinkResurrector</span>
        </span>
      )}
    </div>
  );
}
