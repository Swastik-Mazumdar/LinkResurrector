import { AnimatePresence, motion } from 'framer-motion';
import Icon from './Icon.jsx';

export default function Toast({ toast, message }) {
  const text = toast?.message ?? message;
  const isError = toast?.tone === 'error';

  return (
    <AnimatePresence>
      {text && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.97 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className={`lr-glass fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium shadow-modal ${
            isError ? 'border-rose-500/35 text-rose-200' : 'text-zinc-100'
          }`}
        >
          <Icon
            name={isError ? 'alert-triangle' : 'check'}
            className={`h-3.5 w-3.5 ${isError ? 'text-rose-400' : 'text-accent'}`}
          />
          <span>{text}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
