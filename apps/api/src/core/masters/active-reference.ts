/**
 * Active / Inactive rule for references: an inactive master is "do not use for new work". When a
 * save NEWLY selects a record (a user's role, an item's UOM, an invoice's customer …):
 * - not found in the company (or another company's id) → 400 `validation_failed` field error
 *   "<Thing> not found. Choose one from the list." (never reveals the other company's record);
 * - inactive → 400 field error "<Thing> <code or name> is inactive. Choose an active one.".
 * Keeping the value that is already saved is always allowed, so old records stay editable.
 *
 *   await assertActiveReferences([
 *     { path: 'roleId', label: 'Role', id: input.roleId, savedId: before?.roleId,
 *       load: (id) => findRoleReference(t, id) },
 *   ]);
 */
import { fieldErrors, type FieldIssue } from '../http/app-error.js';

export interface ReferenceRow {
  isActive: boolean;
  /** What the user knows the record by: its code, else its name. */
  display: string;
}

export interface ReferenceCheck {
  /** Field path in the request body (`roleId`, `lines.2.itemId`). */
  path: string;
  /** The thing, capitalised: `Role`, `Unit`, `Customer`. */
  label: string;
  id: string | null | undefined;
  /** The value already saved on the record being edited (allowed even when inactive). */
  savedId?: string | null | undefined;
  /** Loads the record in the current tenant (RLS-scoped), whatever its status. */
  load: (id: string) => Promise<ReferenceRow | null>;
}

/** Checks every reference; throws ONE `validation_failed` listing all bad fields. */
export async function assertActiveReferences(checks: readonly ReferenceCheck[]): Promise<void> {
  const issues: FieldIssue[] = [];
  for (const check of checks) {
    if (check.id === null || check.id === undefined || check.id === check.savedId) continue;
    const row = await check.load(check.id);
    if (!row) {
      issues.push({
        path: check.path,
        code: 'reference_not_found',
        message: `${check.label} not found. Choose one from the list.`,
      });
    } else if (!row.isActive) {
      issues.push({
        path: check.path,
        code: 'reference_inactive',
        message: `${check.label} ${row.display} is inactive. Choose an active one.`,
      });
    }
  }
  if (issues.length > 0) throw fieldErrors(issues);
}
