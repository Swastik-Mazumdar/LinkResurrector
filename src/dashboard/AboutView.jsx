import { motion } from 'framer-motion';
import Logo from '../components/Logo.jsx';

const EASE = [0.22, 1, 0.36, 1];

export default function AboutView() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: EASE }}
      className="lr-surface flex min-h-[58vh] flex-col items-center justify-center rounded-md py-12 text-center"
    >
      <Logo size="xl" showWordmark={false} glow />

      <div className="mt-6 space-y-1.5">
        <h2 className="text-xl font-semibold tracking-tight text-white">
          LinkResurrector
        </h2>
        <p className="font-mono text-xs tabular-nums text-zinc-400">
          Version 1.2.1
        </p>
        <p className="pt-1 text-xs text-zinc-500">
          Autonomous link archival, migration verification, and exit navigation guard.
        </p>
      </div>

      <div className="my-6 h-px w-16 bg-white/10" />

      <p className="text-xs font-medium text-zinc-400">
        Built by Swastik Mazumdar
      </p>
    </motion.div>
  );
}
