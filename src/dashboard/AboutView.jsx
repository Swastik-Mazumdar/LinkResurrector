import { motion } from 'framer-motion';
import Logo from '../components/Logo.jsx';

const EASE = [0.22, 1, 0.36, 1];

export default function AboutView() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: EASE }}
      className="flex min-h-[60vh] flex-col items-center justify-center py-12"
    >
      <div className="flex flex-col items-center gap-6 rounded-2xl border border-white/10 bg-panel/90 px-12 py-12 text-center shadow-card">
        <Logo size="xl" showWordmark={false} glow />

        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">
            <span className="text-white">Link</span>
            <span className="text-zinc-400">Resurrector</span>
          </h2>
          <p className="text-xs font-medium tracking-wide text-zinc-400">
            Version 1.2.0
          </p>
          <p className="pt-0.5 text-xs text-zinc-500">
            Autonomous link archival, recovery &amp; safe navigation guard
          </p>
        </div>

        <div className="w-20 border-t border-white/10" />

        <p className="text-sm font-medium tracking-wide text-zinc-300">
          Made by Swastik
        </p>
      </div>
    </motion.div>
  );
}
