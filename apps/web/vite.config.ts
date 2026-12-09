import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

/** Port of the local API (apps/api). The dev server proxies `/api` to it so the browser uses one origin. */
const apiPort = Number(process.env.API_PORT ?? 3001);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    // '@erp/source' makes workspace packages resolve to their TypeScript source (no pre-build needed).
    conditions: ['@erp/source', ...defaultClientConditions],
  },
  // Vitest runs code through Vite's SSR pipeline, which has its own conditions: without this,
  // tests would load the stale compiled `dist/` of workspace packages instead of their source.
  ssr: {
    resolve: { conditions: ['@erp/source', ...defaultServerConditions] },
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${String(apiPort)}`, changeOrigin: false },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rolldownOptions: {
      output: {
        // The framework every page needs, in its own chunks: it changes far less often than the
        // app, so browsers keep it cached across deploys, and the app entry stays small. Only
        // libraries the first page always loads belong here; a group pulls its whole chunk in
        // eagerly, so screen-only libraries (TanStack Table, date-fns) stay in their lazy chunks.
        codeSplitting: {
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'router', test: /[\\/]node_modules[\\/]react-router[\\/]/ },
            { name: 'zod', test: /[\\/]node_modules[\\/]zod[\\/]/ },
            {
              name: 'tanstack',
              test: /[\\/]node_modules[\\/]@tanstack[\\/](query-core|react-query|form-core|react-form|store|react-store)[\\/]/,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
