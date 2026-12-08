import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

/**
 * The observation contracts are browser-safe modules, but the package barrel also re-exports
 * Node-only repositories. A production build tree-shakes those away; the dev server does not, so
 * `pnpm dev` points the specifier at the contract module itself. Production resolution is
 * untouched and keeps following the package's own entry.
 */
const observationContractEntry = fileURLToPath(
  new URL('../../packages/observability/src/society/societyObservation.ts', import.meta.url),
);

export default defineConfig(({ command }) => ({
  root: fileURLToPath(new URL('./', import.meta.url)),
  base: '/ui/',
  publicDir: false,
  plugins: [react()],
  resolve: {
    alias: command === 'serve' ? { '@aivilization/observability': observationContractEntry } : {},
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 0,
    manifest: true,
    chunkSizeWarningLimit: 750,
  },
  server: {
    host: '127.0.0.1',
    port: 4318,
    proxy: {
      '/runtime': 'http://127.0.0.1:4317',
      '/simulations': 'http://127.0.0.1:4317',
      '/access': 'http://127.0.0.1:4317',
    },
  },
}));
