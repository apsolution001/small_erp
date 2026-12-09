// @ts-check
/**
 * drizzle-kit config. `db:generate` writes SQL migrations from `src/db/schema` into `drizzle/`
 * (no database needed). Apply them with `db:migrate` (src/db/migrate.ts, drizzle-orm migrator).
 * After generating, run prettier on `drizzle/meta/*.json` (the repo format check covers JSON)
 * (`db:generate` does this).
 *
 * Plain JS on purpose: a root-level `.ts` file is outside the API tsconfig `include`, so the
 * type-aware lint cannot parse it.
 */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
  strict: true,
  verbose: true,
});
