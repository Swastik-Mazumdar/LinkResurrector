/**
 * Lightweight Apple-inspired Liquid Glass container.
 * Uses hardware-composited CSS backdrop blur and crisp specular rims
 * without continuous pointermove DOM mutations or heavy SVG shaders.
 */
export default function LiquidSurface({
  as: Component = 'div',
  tilt = false,
  className = '',
  children,
  ...props
}) {
  return (
    <Component
      className={`lr-glass lr-surface ${tilt ? 'transition-transform duration-200 hover:-translate-y-0.5' : ''} ${className}`}
      {...props}
    >
      {children}
    </Component>
  );
}
