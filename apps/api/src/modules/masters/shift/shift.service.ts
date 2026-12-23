/**
 * Shift business rules (copy of the Payment term service):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - no code: the NAME is unique per company in any case; a clash is a field error on `name`;
 * - the times are optional and only for information (shared schema + table check);
 * - an inactive shift is "do not use for new work": never deleted, refused when newly selected on a
 *   Daily Production Entry (`findShiftReference` + `assertActiveReferences`);
 * - another company's id is simply "not found" (404).
 */
import type { OptionsResponse, Shift } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import {
  allShifts,
  findShift,
  insertShift,
  listShifts,
  SHIFT_NAME_UNIQUE,
  shiftOptions,
  updateShift,
  type ShiftRow,
  type ShiftSort,
  type ShiftValues,
} from './shift.repo.js';

const ENTITY = 'shift';
const NOT_FOUND = 'This shift was not found. It may have been removed.';

export function toShift(row: ShiftRow): Shift {
  return {
    id: row.id,
    name: row.name,
    startTime: row.startTime,
    endTime: row.endTime,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function duplicateName(name: string): AppError {
  return fieldErrors([
    {
      path: 'name',
      code: 'duplicate',
      message: `The name "${name}" is already used by another shift. Use a different name.`,
    },
  ]);
}

/** Runs a write; a clash on the name's unique index becomes a field error. */
async function savingName<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, SHIFT_NAME_UNIQUE)) throw duplicateName(name);
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<ShiftRow> {
  const row = await findShift(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

export async function listShiftPage(
  ctx: ServiceContext,
  query: ListQuery<ShiftSort>,
): Promise<ListPage<Shift>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listShifts(t, query));
  return { ...page, items: page.items.map(toShift) };
}

export function listShiftOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => shiftOptions(t, query));
}

export async function getShift(ctx: ServiceContext, id: string): Promise<Shift> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findShift(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toShift(row);
}

export function createShift(ctx: ServiceContext, input: ShiftValues): Promise<Shift> {
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const row = await insertShift(t, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.shift.create',
        entityType: ENTITY,
        entityId: row.id,
        changes: createdFields({ name: row.name, startTime: row.startTime, endTime: row.endTime }),
      });
      return toShift(row);
    }),
  );
}

export function updateShiftRecord(
  ctx: ServiceContext,
  id: string,
  input: ShiftValues,
): Promise<Shift> {
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      const changes = changedFields(before, input);
      if (!changes) return toShift(before);
      const row = await updateShift(t, id, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.shift.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toShift(row);
    }),
  );
}

/** Deactivate / activate. Already in that state: no change, no audit row. */
export function setShiftActive(ctx: ServiceContext, id: string, isActive: boolean): Promise<Shift> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toShift(before);
    const row = await updateShift(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.shift.activate' : 'masters.shift.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toShift(row);
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportShifts(
  ctx: ServiceContext,
  query: Pick<ListQuery<ShiftSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<ShiftRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allShifts(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.shift.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
