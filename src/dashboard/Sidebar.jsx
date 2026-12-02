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
    <aside className="lr-rail flex w-[216px] shrink-0 flex-col border-r border-white/[0.08] bg-panel px-3 py-4">
      <div className="px-2 pb-5">
        <Logo size="sm" showWordmark />
      </div>

      <nav aria-label="Dashboard sections" className="flex-1 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`relative flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                active
                  ? 'bg-white/[0.06] text-white'
                  : 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="lr-nav-rail"
                  transition={{ duration: 0.2, ease: EASE }}
                  className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-accent"
                />
              )}

              <span className="flex items-center gap-2.5">
                <Icon
                  name={item.icon}
                  className={`h-3.5 w-3.5 transition-colors ${active ? 'text-white' : 'text-zinc-500'}`}
                />
                {item.label}
              </span>
              {item.badge && deadCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                  {deadCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/[0.08] px-2 pt-3 text-[11px] text-zinc-500">
        <div className="flex items-center gap-2 text-zinc-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse-dot" />
          <span className="font-medium">Autonomous</span>
        </div>
        <div className="mt-0.5 text-[11px] text-zinc-500">
          {AUTO_SYNC_LABEL}
        </div>
      </div>
    </aside>
  );
}
