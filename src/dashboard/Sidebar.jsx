import { motion } from 'framer-motion';
import Icon from '../components/Icon.jsx';
import Logo from '../components/Logo.jsx';
import { AUTO_SYNC_LABEL } from '../services/linkService.js';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: 'grid' },
  { id: 'links', label: 'Saved Links', icon: 'link' },
  { id: 'dead', label: 'Dead · 404s', icon: 'x-circle', badge: true },
  { id: 'resurrector', label: 'Resurrector', icon: 'activity' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'about', label: 'About', icon: 'info' },
];

const EASE = [0.22, 1, 0.36, 1];

export default function Sidebar({ view, onNavigate, deadCount }) {
  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-white/10 bg-panel px-4 py-6">
      <div className="px-2 pb-6">
        <Logo size="md" showWordmark />
      </div>

      <nav aria-label="Dashboard sections" className="flex-1 space-y-1">
        {NAV_ITEMS.map((item) => {
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`relative flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-200 ${
                active ? 'text-white' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="lr-nav-pill"
                  transition={{ duration: 0.24, ease: EASE }}
                  className="absolute inset-0 rounded-lg border border-crimson/25 bg-crimson/[0.11]"
                />
              )}

              <span className="relative z-10 flex items-center gap-2.5">
                <Icon
                  name={item.icon}
                  className={`h-4 w-4 transition-colors ${active ? 'text-crimson' : ''}`}
                />
                {item.label}
              </span>
              {item.badge && deadCount > 0 && (
                <span className="relative z-10 rounded-full bg-crimson/15 px-2 py-0.5 text-[11px] font-medium tabular-nums text-crimson">
                  {deadCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3 text-xs text-zinc-400">
        <div className="flex items-center gap-2 font-medium text-zinc-200">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse-dot" />
          Autonomous Mode
        </div>
        <p className="mt-1 leading-relaxed text-[11px] text-zinc-500">
          {AUTO_SYNC_LABEL}. Quiet background verification keeps vault health current.
        </p>
      </div>
    </aside>
  );
}
