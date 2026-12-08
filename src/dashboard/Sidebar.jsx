import { AnimatePresence, motion } from 'framer-motion';
import Logo from '../components/Logo.jsx';
import Icon from '../components/Icon.jsx';
import LiquidSurface from '../components/LiquidSurface.jsx';
import { AUTO_SYNC_LABEL } from '../services/linkService.js';

export const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: 'grid', group: 'Vault', shortcut: '1' },
  { id: 'links', label: 'Saved Links', icon: 'link', group: 'Vault', shortcut: '2' },
  { id: 'dead', label: 'Dead · 404s', icon: 'lock', group: 'Vault', shortcut: '3' },
  { id: 'resurrector', label: 'Resurrector', icon: 'activity', group: 'Tools', shortcut: '4' },
  { id: 'settings', label: 'Settings', icon: 'settings', group: 'Tools', shortcut: '5' },
  { id: 'about', label: 'About', icon: 'info', group: 'Tools', shortcut: '6' },
];

const SPRING_PILL = { type: 'spring', stiffness: 420, damping: 32, mass: 0.8 };
const SPRING_RAIL = { type: 'spring', stiffness: 360, damping: 32, mass: 0.85 };
const GROUPS = ['Vault', 'Tools'];

export default function Sidebar({
  view,
  onNavigate,
  deadCount,
  autoCheckLabel = AUTO_SYNC_LABEL,
  collapsed = false,
  onToggleCollapse,
}) {
  return (
    <motion.div
      initial={false}
      animate={{ width: collapsed ? 76 : 264 }}
      transition={SPRING_RAIL}
      className="m-3 mr-0 hidden shrink-0 md:flex"
    >
      <LiquidSurface
        as="aside"
        className="lr-rail flex h-full w-full flex-col rounded-2xl px-3 py-4"
      >
        {/* YouTube-style 3-bar toggle + Brand */}
        <div className={`mb-5 flex items-center gap-3 px-1 pt-0.5 ${collapsed ? 'justify-center' : ''}`}>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white active:scale-[0.95]"
          >
            <Icon name="menu" className="h-[18px] w-[18px]" />
          </button>

          <AnimatePresence initial={false}>
            {!collapsed && (
              <motion.div
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -6 }}
                transition={{ duration: 0.16 }}
                className="flex min-w-0 items-center gap-2.5 overflow-hidden"
              >
                <Logo size="sm" showWordmark={false} />
                <div className="min-w-0 leading-none">
                  <div className="truncate text-[14px] font-semibold tracking-[-0.015em] text-white">
                    LinkResurrector
                  </div>
                  <div className="mt-1 font-mono text-[10px] tracking-[0.04em] text-zinc-500">
                    v1.3.0
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Grouped navigation */}
        <nav aria-label="Dashboard navigation" className="flex-1 space-y-5">
          {GROUPS.map((group) => (
            <div key={group} className="space-y-1">
              {!collapsed ? (
                <div className="px-3 pb-1 text-[11px] font-medium text-zinc-500">
                  {group}
                </div>
              ) : (
                <div className="mx-2 my-2 border-t border-white/[0.06]" />
              )}

              {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    title={collapsed ? item.label : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={`group relative flex w-full items-center rounded-xl transition-colors duration-150 active:scale-[0.985] ${
                      collapsed ? 'justify-center px-0 py-2.5' : 'justify-between px-3 py-2.5 text-left'
                    } ${active ? 'font-medium text-white' : 'text-zinc-400 hover:text-zinc-100'}`}
                  >
                    {active && (
                      <motion.span
                        layoutId="lr-nav-pill"
                        transition={SPRING_PILL}
                        className="lr-glass-subtle absolute inset-0 rounded-xl border border-white/[0.14] bg-white/[0.08]"
                      />
                    )}

                    <span className="relative z-10 flex items-center gap-3">
                      <Icon
                        name={item.icon}
                        className={`h-[18px] w-[18px] shrink-0 transition-colors duration-150 ${
                          active ? 'text-accent' : 'text-zinc-500 group-hover:text-zinc-200'
                        }`}
                      />
                      {!collapsed && (
                        <span className="truncate text-[13.5px]">{item.label}</span>
                      )}
                    </span>

                    {!collapsed && (
                      <span className="relative z-10 flex items-center gap-1.5">
                        {item.id === 'dead' && deadCount > 0 && (
                          <span className="font-mono text-[11px] tabular-nums text-rose-400">
                            {deadCount}
                          </span>
                        )}
                        <kbd className="hidden rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-500 opacity-0 transition-opacity group-hover:opacity-100 sm:inline-block">
                          {item.shortcut}
                        </kbd>
                      </span>
                    )}

                    {collapsed && item.id === 'dead' && deadCount > 0 && (
                      <span className="absolute right-2.5 top-2 z-10 h-1.5 w-1.5 rounded-full bg-rose-400" />
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Footer status */}
        {!collapsed && (
          <div className="mt-4 border-t border-white/[0.06] pt-3">
            <div className="px-2 py-1 font-mono text-[11px] text-zinc-400">
              {autoCheckLabel}
            </div>
          </div>
        )}
      </LiquidSurface>
    </motion.div>
  );
}
