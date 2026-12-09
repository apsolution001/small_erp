import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// '@erp/source' makes workspace packages resolve to their TypeScript source (no pre-build needed).
const conditions = ['@erp/source', ...defaultServerConditions];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
