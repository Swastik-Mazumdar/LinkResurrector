import { motion } from 'framer-motion';
import Icon from './Icon.jsx';

const EASE = [0.22, 1, 0.36, 1];

/** Live search and filter input with smooth ease-out transitions. */
export default function SearchBar({ value, onChange, resultCount }) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 8 },
        show: { opacity: 1, y: 0, transition: { duration: 0.24, ease: EASE } },
      }}
      className="flex items-center gap-3 rounded-xl border border-white/10 bg-panel/90 px-3.5 py-2.5 shadow-card focus-within:border-crimson/55 transition-colors duration-200"
    >
      <Icon name="search" className="h-4 w-4 shrink-0 text-zinc-400" />
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search links, domains, statuses…"
        aria-label="Search saved links"
        className="w-full bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          className="shrink-0 rounded-md border border-white/10 px-2 py-0.5 text-[11px] text-zinc-400 transition-colors hover:border-crimson/40 hover:text-crimson"
        >
          Clear
        </button>
      ) : null}
      <span className="shrink-0 text-[11px] tabular-nums text-zinc-500">
        {resultCount} result{resultCount === 1 ? '' : 's'}
      </span>
    </motion.div>
  );
}
