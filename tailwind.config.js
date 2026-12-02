/** @type {import('tailwindcss').Config} */
export default {
  content: ['./popup.html', './dashboard.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: 'rgb(var(--lr-bg-rgb) / <alpha-value>)',
        panel: 'rgb(var(--lr-surface-rgb) / <alpha-value>)',
        elevated: 'rgb(var(--lr-elevated-rgb) / <alpha-value>)',
        accent: 'rgb(var(--lr-accent-rgb) / <alpha-value>)',
        'accent-deep': 'rgb(var(--lr-accent-deep-rgb) / <alpha-value>)',
        frost: 'rgb(var(--lr-text-rgb) / <alpha-value>)',
      },
      boxShadow: {
        subtle: '0 1px 2px rgba(0, 0, 0, 0.2)',
        modal: '0 24px 48px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.08)',
      },
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          'JetBrains Mono',
          'SFMono-Regular',
          'ui-monospace',
          'SF Mono',
          'Menlo',
          'monospace',
        ],
      },
      keyframes: {
        'pulse-dot': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' },
        },
      },
      animation: {
        'pulse-dot': 'pulse-dot 2s cubic-bezier(0.22, 1, 0.36, 1) infinite',
      },
    },
  },
  plugins: [],
};
