/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        bench: {
          950: '#070b12',
          900: '#0c121e',
          850: '#111a2b',
          800: '#162236',
          700: '#1f304a',
          600: '#2d4365',
        },
      },
    },
  },
  plugins: [],
};
