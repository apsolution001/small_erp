import { defineConfig } from 'vitest/config';

export default defineConfig({
  // '@erp/source': the prices are tested from the TypeScript source of the shared package.
  ssr: { resolve: { conditions: ['@erp/source', 'module', 'node', 'import', 'default'] } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
