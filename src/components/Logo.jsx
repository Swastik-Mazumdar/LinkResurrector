import { motion } from 'framer-motion';

const SIZES = {
  sm: { badge: 22, text: 'text-[13px]' },
  md: { badge: 26, text: 'text-[14px]' },
  lg: { badge: 34, text: 'text-[18px]' },
  xl: { badge: 56, text: 'text-[28px]' },
};

const EASE = [0.22, 1, 0.36, 1];

export default function Logo({ size = 'md', showWordmark = true, glow = false }) {
  const s = SIZES[size];

  return (
    <div className="flex items-center gap-2.5 select-none">
      <motion.div
        whileHover={{ y: -0.5 }}
        whileTap={{ scale: 0.96 }}
        transition={{ duration: 0.18, ease: EASE }}
        className="shrink-0"
        style={glow ? { filter: 'drop-shadow(0 8px 20px rgba(0, 0, 0, 0.35))' } : undefined}
      >
        <svg
          width={s.badge}
          height={s.badge}
          viewBox="0 0 64 64"
          role="img"
          aria-label="LinkResurrector logo"
        >
          <rect
            x="3"
            y="3"
            width="58"
            height="58"
            rx="12"
            fill="#14171D"
            stroke="rgba(255,255,255,0.18)"
            strokeWidth="2.5"
          />
          <rect x="20" y="47" width="24" height="3.5" rx="1.75" fill="#5E8BFF" />
          <text
            x="32"
            y="30"
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
            fontSize="24"
            fontWeight="700"
            letterSpacing="-1.5"
            fill="#EEF0F3"
          >
            LR
          </text>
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
