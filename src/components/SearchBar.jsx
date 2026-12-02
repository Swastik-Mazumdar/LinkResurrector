import Icon from './Icon.jsx';

/** Flush hairline command-style search bar with inline item count. */
export default function SearchBar({ value, onChange, resultCount }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-white/[0.08] py-2.5 transition-colors focus-within:border-accent/60">
      <Icon name="search" className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Filter links by name, domain, category, or status…"
        aria-label="Search saved links"
        className="w-full bg-transparent text-[13px] text-white placeholder:text-zinc-500 focus:outline-none"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          Clear
        </button>
      ) : null}
      <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">
        {resultCount} {resultCount === 1 ? 'item' : 'items'}
      </span>
    </div>
  );
}
