/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        forest: '#193C31',
        forestDeep: '#112A22',
        forestMid: '#245243',
        sage: '#648575',
        lime: '#D6E7BA',
        amberMuted: '#C49A64',
        atlasBg: '#F4F3EC',
        atlasText: '#222925',
        atlasMuted: '#586B60',
        atlasSurface: '#FFFFFF',
        atlasBorder: '#D8DED3',
        atlasSoftGreen: '#E2EBD6',
      },
      fontFamily: {
        display: [
          'Fraunces',
          'Georgia',
          'Cambria',
          '"Times New Roman"',
          'serif',
        ],
        sans: [
          '"Plus Jakarta Sans"',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'sans-serif',
        ],
        mono: [
          '"IBM Plex Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      borderRadius: {
        atlas: '10px',
      },
      boxShadow: {
        atlas: '0 1px 2px rgba(25, 60, 49, 0.04), 0 8px 24px -12px rgba(25, 60, 49, 0.09)',
        atlasFloat: '0 4px 12px rgba(25, 60, 49, 0.07), 0 18px 40px -16px rgba(25, 60, 49, 0.14)',
        atlasDark: '0 16px 40px -16px rgba(10, 26, 20, 0.45)',
      },
    },
  },
  plugins: [],
};
