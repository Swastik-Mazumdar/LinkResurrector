import { useEffect, useRef } from 'react';
import Icon from './Icon.jsx';

export default function SearchBar({ value, onChange, placeholder = 'Search saved links' }) {
  const inputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="lr-input-box lr-glass-subtle relative flex items-center rounded-lg transition-colors focus-within:border-accent/55">
      <Icon
        name="search"
        className="pointer-events-none ml-3 h-3.5 w-3.5 shrink-0 text-zinc-500"
      />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-transparent py-2 pl-2.5 pr-12 text-xs text-white placeholder-zinc-500 focus:outline-none"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Clear search"
          className="mr-2 rounded-md px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          Esc
        </button>
      ) : (
        <kbd className="pointer-events-none mr-2.5 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
          /
        </kbd>
      )}
    </div>
  );
}
