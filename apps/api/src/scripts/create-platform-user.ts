/**
 * Platform-owner script: creates a Cipherverse team (platform / master admin) user.
 *
 *   corepack pnpm --filter @erp/api platform:create-user <email> "<name>"     (dev, tsx)
 *   node dist/scripts/create-platform-user.js <email> "<name>"                (built image)
 *
 * Prints a random temporary password ONCE; give it to the person privately. They must change it at
 * their first platform login. An email that is already a platform user → error, exit code 1.
 * Logic: core/platform/platform-user-create.ts.
 */
import {
  createPlatformUser,
  PlatformUserCreateError,
} from '../core/platform/platform-user-create.js';
import { createDatabase } from '../db/client.js';
import { isEntryPoint } from '../db/entry-point.js';

async function main(): Promise<void> {
  const [email, name] = process.argv.slice(2);
  if (email === undefined || name === undefined || process.argv.length > 4) {
    throw new PlatformUserCreateError('Usage: platform:create-user <email> "<name>"');
  }
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') {
    throw new PlatformUserCreateError('DATABASE_URL is not set');
  }
  const database = createDatabase(
    { DATABASE_URL: url },
    { maxConnections: 1, applicationName: 'small-erp-create-platform-user' },
  );
  try {
    const created = await createPlatformUser(database.db, email, name);
    console.log(`Platform user created: ${created.name} <${created.email}>`);
    console.log('Temporary password:');
    console.log('');
    console.log(`  ${created.temporaryPassword}`);
    console.log('');
    console.log('It is shown only this once. Give it to the person privately.');
    console.log('They must change it at their first platform login.');
  } finally {
    await database.close();
  }
}

if (isEntryPoint(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof PlatformUserCreateError ? error.message : error);
    process.exitCode = 1;
  });
}
