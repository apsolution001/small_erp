/**
 * Platform-owner script: resets a user's password to a random temporary one.
 *
 *   corepack pnpm --filter @erp/api admin:reset-password <email>      (dev, tsx)
 *   node dist/scripts/reset-password.js <email>                       (built image)
 *
 * Prints the temporary password ONCE; give it to the user privately. All their sessions end and
 * they must change the password at their next login. Unknown email → error, exit code 1.
 * Logic: core/auth/admin-password-reset.ts.
 */
import { AdminPasswordResetError, resetUserPassword } from '../core/auth/admin-password-reset.js';
import { createDatabase } from '../db/client.js';
import { isEntryPoint } from '../db/entry-point.js';

async function main(): Promise<void> {
  const email = process.argv[2];
  if (email === undefined || email.trim() === '' || process.argv.length > 3) {
    throw new AdminPasswordResetError('Usage: admin:reset-password <email>');
  }
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') {
    throw new AdminPasswordResetError('DATABASE_URL is not set');
  }
  const database = createDatabase(
    { DATABASE_URL: url },
    { maxConnections: 1, applicationName: 'small-erp-reset-password' },
  );
  try {
    const result = await resetUserPassword(database.db, email);
    console.log(`Temporary password for ${result.email}:`);
    console.log('');
    console.log(`  ${result.temporaryPassword}`);
    console.log('');
    console.log('It is shown only this once. Give it to the user privately.');
    console.log('All their sessions have ended; they must change it at their next login.');
    if (!result.isActive) {
      console.log('Warning: this user is switched off and cannot log in until switched on again.');
    }
  } finally {
    await database.close();
  }
}

if (isEntryPoint(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof AdminPasswordResetError ? error.message : error);
    process.exitCode = 1;
  });
}
