/**
 * Queries of `platform_email_settings` (one row, id 1), the only place that touches the table:
 * the email sender reads it before every send, the master admin feature
 * (modules/platform/email-settings) reads and saves it. Platform table: always the API's own
 * connection (`app.db` / a platform transaction), never `withTenant`.
 */
import { eq } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { platformUsers } from '../../db/schema/platform.js';
import {
  EMAIL_SETTINGS_ROW_ID,
  platformEmailSettings,
  type PlatformEmailSettingsRow,
} from '../../db/schema/platform-settings.js';

type Queryable = Db | Tx;

/** The saved settings, or `undefined` when none are saved. `lock` = `FOR UPDATE` (in a transaction). */
export async function findEmailSettingsRow(
  db: Queryable,
  options: { lock?: boolean } = {},
): Promise<PlatformEmailSettingsRow | undefined> {
  const query = db
    .select()
    .from(platformEmailSettings)
    .where(eq(platformEmailSettings.id, EMAIL_SETTINGS_ROW_ID));
  const rows = await (options.lock === true ? query.for('update') : query);
  return rows[0];
}

/** The saved settings with the name of the team member who saved them last. */
export async function findEmailSettingsWithEditor(
  db: Queryable,
): Promise<{ row: PlatformEmailSettingsRow; updatedByName: string | null } | undefined> {
  const rows = await db
    .select({ row: platformEmailSettings, updatedByName: platformUsers.name })
    .from(platformEmailSettings)
    .leftJoin(platformUsers, eq(platformUsers.id, platformEmailSettings.updatedBy))
    .where(eq(platformEmailSettings.id, EMAIL_SETTINGS_ROW_ID));
  return rows[0];
}

export type EmailSettingsWrite = Omit<PlatformEmailSettingsRow, 'id'>;

/** Creates the one row or replaces every value of it. */
export async function saveEmailSettingsRow(
  tx: Tx,
  values: EmailSettingsWrite,
): Promise<PlatformEmailSettingsRow> {
  const [row] = await tx
    .insert(platformEmailSettings)
    .values({ id: EMAIL_SETTINGS_ROW_ID, ...values })
    .onConflictDoUpdate({ target: platformEmailSettings.id, set: values })
    .returning();
  if (!row) throw new Error('Saving the email settings returned no row');
  return row;
}
