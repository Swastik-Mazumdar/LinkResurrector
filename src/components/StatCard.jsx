import LiquidSurface from './LiquidSurface.jsx';

export default function StatCard({ label, value, hint, sub, tone = 'default', active = false, onClick }) {
  const caption = hint ?? sub;
  const toneClass =
    tone === 'accent'
      ? 'text-sky-300'
      : tone === 'danger'
        ? 'text-rose-400'
        : tone === 'ok'
          ? 'text-emerald-400'
          : 'text-white';

  const baseClass = `group rounded-2xl px-4 py-3.5 text-left transition-all duration-150 ${
    active
      ? 'border-accent/50 bg-accent/[0.08]'
      : onClick
        ? 'cursor-pointer hover:border-white/20 active:scale-[0.985]'
        : ''
  }`;

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-zinc-400">{label}</span>
        {active && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
      </div>
      <div className={`mt-2 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums ${toneClass}`}>
        {value}
      </div>
      {caption && <div className="mt-1.5 truncate text-[11px] text-zinc-500">{caption}</div>}
    </>
  );

  if (onClick) {
    return (
      <LiquidSurface as="button" type="button" tilt onClick={onClick} className={baseClass}>
        {content}
      </LiquidSurface>
    );
  }

  return <LiquidSurface tilt className={baseClass}>{content}</LiquidSurface>;
}
