import { motion } from 'framer-motion';

const SIZES = {
  sm: { badge: 26, radius: 13, font: 25, text: 'text-[13px]' },
  md: { badge: 34, radius: 13, font: 25, text: 'text-[16px]' },
  lg: { badge: 46, radius: 14, font: 25, text: 'text-[22px]' },
  xl: { badge: 92, radius: 16, font: 25, text: 'text-[40px]' },
};

const EASE = [0.22, 1, 0.36, 1];

export default function Logo({ size = 'md', showWordmark = true, glow = false }) {
  const s = SIZES[size];

  return (
    <div className="flex items-center gap-2.5 select-none">
      <motion.div
        whileHover={{ y: -1 }}
        whileTap={{ scale: 0.96 }}
        transition={{ duration: 0.2, ease: EASE }}
        className="shrink-0"
        style={glow ? { filter: 'drop-shadow(0 8px 18px rgba(0, 0, 0, 0.32))' } : undefined}
      >
        <svg
          width={s.badge}
          height={s.badge}
          viewBox="0 0 64 64"
          role="img"
          aria-label="LinkResurrector logo"
        >
          <rect
            x="2.5"
            y="2.5"
            width="59"
            height="59"
            rx={s.radius}
            fill="#16191D"
            stroke="rgba(255,255,255,0.2)"
            strokeWidth="2.5"
          />
          <rect x="18" y="47" width="28" height="4" rx="2" fill="#D95F38" />
          <text
            x="32"
            y="30"
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
            fontSize={s.font}
            fontWeight="700"
            letterSpacing="-1.5"
            fill="#EAECEF"
          >
            LR
          </text>
        </svg>
      </motion.div>

      {showWordmark && (
        <span className={`tracking-tight leading-none ${s.text}`}>
          <span className="font-semibold text-white">Link</span>
          <span className="font-normal text-zinc-400">Resurrector</span>
        </span>
      )}
    </div>
  );
}
