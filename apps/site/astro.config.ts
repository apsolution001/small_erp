import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

/**
 * Static pages for https://sakh.in. The web image serves them next to the app (one domain):
 * `/`, `/features`, `/pricing`, `/contact`, `/privacy`, `/terms` and `/refunds` are this site,
 * everything else is the app (`apps/web/nginx/nginx.conf`). `_site/` keeps its files apart from the app's `/assets/`.
 */
export default defineConfig({
  site: 'https://sakh.in',
  output: 'static',
  build: { format: 'file', assets: '_site' },
  trailingSlash: 'never',
  server: { port: 5175 },
  devToolbar: { enabled: false },
  vite: {
    plugins: [tailwindcss()],
    // Prices come from the source of the shared package, never from a stale `dist/`. An alias, since
    // Astro does not pass the '@erp/source' condition on to the environment that builds the pages.
    resolve: {
      alias: {
        '@erp/shared': fileURLToPath(
          new URL('../../packages/shared/src/index.ts', import.meta.url),
        ),
      },
    },
  },
});
