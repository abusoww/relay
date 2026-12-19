import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        relay: {
          canvas: '#F5F6F8',
          sidebar: '#FAFAFB',
          surface: '#FFFFFF',
          primary: '#2563EB',
          border: '#E5E7EB',
        },
        azdoc: {
          bg: '#0E0F12',
          panel: '#141519',
          card: '#1B1D23',
          sky: '#72B7EB',
        },
      },
    },
  },
  plugins: [],
};

export default config;
