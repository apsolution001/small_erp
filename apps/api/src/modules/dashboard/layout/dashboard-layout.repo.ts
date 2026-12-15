/**
 * The user's saved dashboard layout (`user_dashboard_layouts`, one row per user). Every query runs
 * in a `TenantTx` and ALSO filters by `t.companyId` and the user: a user only ever reads or writes
 * their own row.
 */
import type { DashboardPresetId } from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { userDashboardLayouts } from '../../../db/schema/index.js';

export interface StoredDashboardLayout {
  preset: string;
  /** Unchecked JSON: the service normalizes it before use. */
  layout: unknown;
}

export async function findLayout(
  t: TenantTx,
  userId: string,
): Promise<StoredDashboardLayout | null> {
  const [row] = await t.tx
    .select({ preset: userDashboardLayouts.preset, layout: userDashboardLayouts.layout })
    .from(userDashboardLayouts)
    .where(
      and(eq(userDashboardLayouts.companyId, t.companyId), eq(userDashboardLayouts.userId, userId)),
    );
  return row ?? null;
}

/**
 * Stores the user's layout. `preset` = the preset written on a new row; an existing row keeps its
 * preset unless `replacePreset` (a reset to a preset).
 */
export async function upsertLayout(
  t: TenantTx,
  userId: string,
  values: { preset: DashboardPresetId; layout: unknown; replacePreset: boolean },
): Promise<{ preset: string }> {
  const [row] = await t.tx
    .insert(userDashboardLayouts)
    .values({ companyId: t.companyId, userId, preset: values.preset, layout: values.layout })
    .onConflictDoUpdate({
      target: [userDashboardLayouts.companyId, userDashboardLayouts.userId],
      set: {
        layout: sql`excluded.layout`,
        updatedAt: sql`now()`,
        ...(values.replacePreset ? { preset: sql`excluded.preset` } : {}),
      },
    })
    .returning({ preset: userDashboardLayouts.preset });
  if (!row) throw new Error('Dashboard layout upsert returned no row');
  return row;
}
