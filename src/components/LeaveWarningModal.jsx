import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Icon from './Icon.jsx';
import { domainOf, safeHref } from '../lib/format.js';

const EASE = [0.22, 1, 0.36, 1];

/**
 * Confirmation modal shown whenever the user triggers navigation outside the extension
 * to an external website that has not been added to their Settings whitelist.
 */
export default function LeaveWarningModal({ targetUrl, onCancel, onConfirm, compact = false }) {
  const safeTarget = safeHref(targetUrl);
  const validTarget = safeTarget !== '#';
  const host = validTarget ? domainOf(safeTarget) : '';

  useEffect(() => {
    if (!targetUrl) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onCancel?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [targetUrl, onCancel]);

  return (
    <AnimatePresence>
      {targetUrl && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lr-leave-warning-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: EASE }}
          onClick={onCancel}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.24, ease: EASE }}
            onClick={(e) => e.stopPropagation()}
            className={`w-full rounded-2xl border border-white/15 bg-panel shadow-modal ${
              compact ? 'max-w-[376px] p-4' : 'max-w-md p-6'
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-400">
                <Icon name="alert-triangle" className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="lr-leave-warning-title"
                  className={`${compact ? 'text-sm' : 'text-[15px]'} font-semibold tracking-tight text-white`}
                >
                  You are about to leave the extension and go to a website
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  {host
                    ? `This opens ${host} in a new browser tab outside LinkResurrector.`
                    : 'This opens an external website in a new browser tab.'}
                </p>
              </div>
            </div>

            <div className="mt-3.5 rounded-xl border border-white/10 bg-obsidian/70 px-3 py-2.5">
              <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                Destination URL
              </div>
              <div className="mt-1 break-all font-mono text-[11px] leading-relaxed text-zinc-200 select-all">
                {validTarget ? safeTarget : 'Blocked unsafe URL'}
              </div>
            </div>

            <p className="mt-2.5 text-[11px] text-zinc-500">
              Tip: Add trusted saved sites to your whitelist in Settings to open them directly without this notice.
            </p>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
              >
                Stay Here
              </button>
              <button
                type="button"
                disabled={!validTarget}
                onClick={() => validTarget && onConfirm?.(safeTarget)}
                className="flex items-center gap-1.5 rounded-lg bg-crimson px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-crimson-deep disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="external" className="h-3.5 w-3.5" />
                Continue to Website
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
