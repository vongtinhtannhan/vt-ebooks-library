import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // DjVu.js imports pngjs for an export feature the app does not use.
  resolve: { alias: { 'pngjs/browser': fileURLToPath(new URL('./src/services/no-png.ts', import.meta.url)) } },
  worker: { format: 'es' },
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    // Direct frontend builds also need BigInt used by the ebook parsers.
    target: process.env.TAURI_ENV_PLATFORM === 'macos' || process.env.TAURI_ENV_PLATFORM === 'ios' ? 'safari14' : 'chrome105',
    minify: !process.env.TAURI_ENV_DEBUG ? 'esbuild' : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
