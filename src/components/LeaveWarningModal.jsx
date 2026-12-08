import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Icon from './Icon.jsx';
import { domainOf, safeHref } from '../lib/format.js';

const EASE = [0.22, 1, 0.36, 1];

/**
 * Navigation confirmation dialog displayed whenever leaving the extension
 * toward a website not on the user's Settings whitelist.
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
          transition={{ duration: 0.16, ease: EASE }}
          onClick={onCancel}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: EASE }}
            onClick={(e) => e.stopPropagation()}
            className={`lr-glass w-full rounded-xl shadow-modal ${
              compact ? 'max-w-[368px] p-4' : 'max-w-[440px] p-5'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <Icon name="alert-triangle" className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0 flex-1">
                <h3
                  id="lr-leave-warning-title"
                  className={`${compact ? 'text-[13px]' : 'text-sm'} font-semibold tracking-tight text-white`}
                >
                  You are about to leave the extension and go to a website
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  {host
                    ? `Confirm opening ${host} in a new browser tab.`
                    : 'Confirm opening this external destination in a new tab.'}
                </p>
              </div>
            </div>

            <div className="lr-glass-subtle mt-3.5 rounded-lg px-3 py-2.5">
              <div className="font-mono text-[11.5px] leading-relaxed text-zinc-200 break-all select-all">
                {validTarget ? safeTarget : 'Blocked unsafe URL'}
              </div>
            </div>

            <p className="mt-2.5 text-[11px] text-zinc-400">
              Saved links added to your Settings whitelist open directly without this confirmation.
            </p>

            <div className="mt-4 flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3.5">
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-all duration-150 hover:border-white/20 hover:bg-white/[0.06] hover:text-white active:scale-[0.97]"
              >
                Stay Here
              </button>
              <button
                type="button"
                disabled={!validTarget}
                onClick={() => validTarget && onConfirm?.(safeTarget)}
                className="flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-all duration-150 hover:bg-accent-deep active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span>Continue</span>
                <Icon name="external" className="h-3 w-3" />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
