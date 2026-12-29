/**
 * Writes of `platform_billing_settings` (one row, id 1); everyone else only reads it through
 * `loadSellerSettings` (core/billing/invoice-parties.ts). Platform table: a platform transaction,
 * never `withTenant`.
 */
import { eq } from 'drizzle-orm';
import type { Tx } from '../../../db/client.js';
import {
  BILLING_SETTINGS_ROW_ID,
  platformBillingSettings,
  type PlatformBillingSettingsRow,
} from '../../../db/schema/index.js';

/** The saved row locked `FOR UPDATE`; undefined when none is saved. */
export async function lockBillingSettingsRow(
  tx: Tx,
): Promise<PlatformBillingSettingsRow | undefined> {
  const [row] = await tx
    .select()
    .from(platformBillingSettings)
    .where(eq(platformBillingSettings.id, BILLING_SETTINGS_ROW_ID))
    .for('update');
  return row;
}

/** Creates the one row or replaces every value of it. */
export async function saveBillingSettingsRow(
  tx: Tx,
  values: Omit<PlatformBillingSettingsRow, 'id'>,
): Promise<PlatformBillingSettingsRow> {
  const [row] = await tx
    .insert(platformBillingSettings)
    .values({ id: BILLING_SETTINGS_ROW_ID, ...values })
    .onConflictDoUpdate({ target: platformBillingSettings.id, set: values })
    .returning();
  if (!row) throw new Error('Saving the billing settings returned no row');
  return row;
}
