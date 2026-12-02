/** @type {import('tailwindcss').Config} */
export default {
  content: ['./popup.html', './dashboard.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: 'rgb(var(--lr-bg-rgb) / <alpha-value>)',
        panel: 'rgb(var(--lr-panel-rgb) / <alpha-value>)',
        crimson: 'rgb(var(--lr-accent-rgb) / <alpha-value>)',
        'crimson-deep': 'rgb(var(--lr-accent-deep-rgb) / <alpha-value>)',
        frost: 'rgb(var(--lr-text-rgb) / <alpha-value>)',
      },
      boxShadow: {
        card: '0 1px 2px rgba(0, 0, 0, 0.16), 0 8px 24px -12px rgba(0, 0, 0, 0.35)',
        modal: '0 20px 48px -12px rgba(0, 0, 0, 0.55)',
        soft: '0 2px 10px -2px rgba(0, 0, 0, 0.25)',
      },
      fontFamily: {
        sans: [
          'Inter',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'sans-serif',
        ],
      },
      keyframes: {
        'pulse-dot': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' },
        },
      },
      animation: {
        'pulse-dot': 'pulse-dot 1.8s cubic-bezier(0.22, 1, 0.36, 1) infinite',
      },
    },
  },
  plugins: [],
};
