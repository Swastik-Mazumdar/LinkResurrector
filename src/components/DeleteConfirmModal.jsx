import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import Icon from './Icon.jsx';

const EASE = [0.22, 1, 0.36, 1];

/**
 * Confirmation modal before permanently deleting a saved link from the vault.
 */
export default function DeleteConfirmModal({ link, onCancel, onConfirm }) {
  useEffect(() => {
    if (!link) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onCancel?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [link, onCancel]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {link && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lr-delete-confirm-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: EASE }}
          onClick={onCancel}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: EASE }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] rounded-2xl border border-white/[0.12] bg-[#111318]/[0.96] p-6 !shadow-none backdrop-blur-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-rose-500/25 bg-rose-500/10 text-rose-400">
                <Icon name="trash" className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="lr-delete-confirm-title"
                  className="text-sm font-semibold tracking-tight text-white"
                >
                  Are you sure you want to delete this link?
                </h3>
                <p className="mt-1 truncate text-xs font-medium text-zinc-300">
                  {link.title || link.url}
                </p>
                {link.url && link.title !== link.url && (
                  <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                    {link.url}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="rounded-full border border-white/[0.1] bg-white/[0.04] px-4 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onConfirm?.(link.id)}
                className="rounded-full bg-rose-500 px-4 py-1.5 text-xs font-medium text-white transition-all duration-150 hover:bg-rose-600 active:scale-[0.97]"
              >
                Delete
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
