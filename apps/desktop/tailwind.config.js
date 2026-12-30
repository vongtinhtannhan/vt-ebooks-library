/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      // Georgia (the default on Windows) detaches Vietnamese tone marks.
      fontFamily: { serif: ['Cambria', '"Times New Roman"', 'serif'] },
      colors: {
        // Palette comes from src/theme.css so the light theme can swap it.
        ...Object.fromEntries(['slate', 'emerald', 'amber', 'red', 'teal', 'blue'].map((name) => [
          name,
          Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
            .map((shade) => [shade, `rgb(var(--${name}-${shade}) / <alpha-value>)`])),
        ])),
        brand: {
          50: '#f0fdf4',
          500: '#22c55e',
          600: '#16a34a',
          900: '#14532d',
        }
      }
    },
  },
  plugins: [],
}
