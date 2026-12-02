import { AnimatePresence, motion } from 'framer-motion';
import Icon from './Icon.jsx';

const EASE = [0.22, 1, 0.36, 1];

/** Understated transient notification strip. */
export default function Toast({ toast }) {
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ duration: 0.2, ease: EASE }}
          className={`fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-medium shadow-modal backdrop-blur-md ${
            toast.tone === 'danger'
              ? 'border-rose-500/40 bg-elevated text-rose-300'
              : 'border-white/15 bg-elevated text-white'
          }`}
        >
          <Icon
            name={toast.tone === 'danger' ? 'x-circle' : 'check'}
            className="h-3.5 w-3.5 shrink-0"
          />
          {toast.message}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
