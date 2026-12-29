/**
 * The seller of every subscription GST invoice (owner 2026-12-29), kept by the Cipherverse team in
 * one platform row. A save applies to the next payment only: each payment keeps its own copy of the
 * seller, so invoices already issued never change.
 *
 * Save = ONE platform transaction: lock the row, write it, write the
 * `platform.billing_settings.update` audit row with the values that changed.
 */
import type { PlatformBillingSettings, platformBillingSettingsInputSchema } from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields } from '../../../core/audit/audit.js';
import { loadSellerSettings } from '../../../core/billing/invoice-parties.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import type { PlatformBillingSettingsRow } from '../../../db/schema/index.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { lockBillingSettingsRow, saveBillingSettingsRow } from './billing-settings.repo.js';

type BillingSettingsValues = z.output<typeof platformBillingSettingsInputSchema>;

/** The values shown and audited: everything except the bookkeeping. */
function visibleFields(row: PlatformBillingSettingsRow) {
  return {
    legalName: row.legalName,
    gstin: row.gstin,
    address: row.address,
    city: row.city,
    stateCode: row.stateCode,
    pincode: row.pincode,
    email: row.email,
    sacCode: row.sacCode,
  };
}

function toSettings(row: PlatformBillingSettingsRow): PlatformBillingSettings {
  return { ...visibleFields(row), updatedAt: row.updatedAt.toISOString() };
}

/** The saved seller details; null while none are saved. */
export async function getBillingSettings(
  ctx: PlatformServiceContext,
): Promise<PlatformBillingSettings | null> {
  const row = await loadSellerSettings(ctx.db);
  return row && toSettings(row);
}

export async function saveBillingSettings(
  ctx: PlatformServiceContext,
  input: BillingSettingsValues,
): Promise<PlatformBillingSettings> {
  return ctx.db.transaction(async (tx) => {
    // The row lock queues two team members saving at once; the second sees the first's values.
    const before = await lockBillingSettingsRow(tx);
    const row = await saveBillingSettingsRow(tx, {
      legalName: input.legalName,
      gstin: input.gstin,
      address: input.address,
      city: input.city,
      stateCode: input.stateCode,
      pincode: input.pincode,
      email: input.email,
      sacCode: input.sacCode,
      updatedBy: ctx.platformUserId,
      updatedAt: ctx.now,
    });
    const after = visibleFields(row);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.billing_settings.update',
      entityType: 'platform_billing_settings',
      changes: before ? changedFields(visibleFields(before), after) : createdFields(after),
    });
    return toSettings(row);
  });
}
