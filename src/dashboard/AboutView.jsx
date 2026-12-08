import Logo from '../components/Logo.jsx';
import LiquidSurface from '../components/LiquidSurface.jsx';

export default function AboutView() {
  return (
    <LiquidSurface as="section" tilt className="flex flex-col items-center justify-center rounded-2xl py-16 text-center">
      <Logo size="xl" showWordmark={false} />
      <h2 className="mt-4 text-lg font-semibold tracking-[-0.02em] text-white">
        LinkResurrector
      </h2>
      <p className="mt-1 font-mono text-xs text-zinc-400">Version 1.3.0</p>
    </LiquidSurface>
  );
}
