/**
 * Test helper: saves the seller's GST details, without which no subscription payment can be quoted
 * or recorded (owner 2026-12-29). The default seller is in Gujarat ('24'). No test framework
 * imports.
 *
 *   await saveTestBillingSettings(tdb.db, team.id);                      // seller in Gujarat
 *   await saveTestBillingSettings(tdb.db, team.id, { stateCode: '27' }); // seller elsewhere
 */
import type { Db } from '../../../db/client.js';
import { BILLING_SETTINGS_ROW_ID, platformBillingSettings } from '../../../db/schema/index.js';

export const TEST_SELLER = {
  legalName: 'Cipherverse Test Seller',
  gstin: '24ABCDE1234F1Z5',
  address: '12 Test Road',
  city: 'Ahmedabad',
  stateCode: '24',
  pincode: '380001',
  email: 'billing@cipherverse.example',
  sacCode: '997331',
} as const;

type SellerValues = { [K in keyof typeof TEST_SELLER]: string };

export async function saveTestBillingSettings(
  db: Db,
  platformUserId: string,
  overrides: Partial<SellerValues> = {},
): Promise<void> {
  const stateCode = overrides.stateCode ?? TEST_SELLER.stateCode;
  const values = {
    ...TEST_SELLER,
    // The table requires the GSTIN to start with the state code.
    gstin: `${stateCode}${TEST_SELLER.gstin.slice(2)}`,
    ...overrides,
    updatedBy: platformUserId,
  };
  await db
    .insert(platformBillingSettings)
    .values({ id: BILLING_SETTINGS_ROW_ID, ...values })
    .onConflictDoUpdate({ target: platformBillingSettings.id, set: values });
}
