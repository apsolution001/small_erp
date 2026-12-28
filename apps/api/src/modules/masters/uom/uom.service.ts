/**
 * UOM business rules — the reference service every master copies:
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - a duplicate code (any case) is a field error on `code` naming the value and the fix;
 * - an inactive UOM is "do not use for new work": never deleted, refused when newly selected
 *   elsewhere (`findUomReference` + `assertActiveReferences`), still shown by name on old records;
 * - decimals can be raised at any time, but not lowered once an item with this MAIN unit is used on
 *   any document (drafts too): 2.5 KG in stock could never be issued in whole KG. A second unit is
 *   only how a line is entered (its stock is kept, and can be issued, in the main unit), so it does
 *   not count. The unit row is locked `FOR UPDATE` and document saves lock their items' units, so
 *   no line can be saved in between;
 * - another company's id is simply "not found" (404).
 */
import type { OptionsResponse, Uom } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { mainUnitIsUsed } from '../item/item-usage.repo.js';
import {
  allUoms,
  findUom,
  insertUom,
  listUoms,
  UOM_CODE_UNIQUE,
  uomOptions,
  updateUom,
  type UomRow,
  type UomSort,
  type UomValues,
} from './uom.repo.js';

const ENTITY = 'uom';

export function toUom(row: UomRow): Uom {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    decimals: row.decimals,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function duplicateCode(code: string): AppError {
  return fieldErrors([
    {
      path: 'code',
      code: 'duplicate',
      message: `Code ${code} is already used by another unit. Use a different code.`,
    },
  ]);
}

/** Runs a write; a clash on the code's unique index becomes a field error. */
async function savingCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, UOM_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

/** Lowering the decimals of a unit whose items are already used is refused. */
async function assertDecimalsChange(t: TenantTx, before: UomRow, decimals: number): Promise<void> {
  if (decimals >= before.decimals || !(await mainUnitIsUsed(t, before.id))) return;
  throw fieldErrors([
    {
      path: 'decimals',
      code: 'decimals_in_use',
      message: `Decimals can't be lowered below ${String(before.decimals)}: items in ${before.code} are already used, and a part quantity could no longer be issued. Create a new unit for new items.`,
    },
  ]);
}

async function existing(t: TenantTx, id: string): Promise<UomRow> {
  const row = await findUom(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', 'This unit was not found. It may have been removed.');
  return row;
}

export async function listUomPage(
  ctx: ServiceContext,
  query: ListQuery<UomSort>,
): Promise<ListPage<Uom>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listUoms(t, query));
  return { ...page, items: page.items.map(toUom) };
}

export function listUomOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => uomOptions(t, query));
}

export async function getUom(ctx: ServiceContext, id: string): Promise<Uom> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findUom(t, id));
  if (!row) throw new AppError('not_found', 'This unit was not found. It may have been removed.');
  return toUom(row);
}

export function createUom(ctx: ServiceContext, input: UomValues): Promise<Uom> {
  return savingCode(input.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const row = await insertUom(t, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.uom.create',
        entityType: ENTITY,
        entityId: row.id,
        changes: createdFields({ code: row.code, name: row.name, decimals: row.decimals }),
      });
      return toUom(row);
    }),
  );
}

export function updateUomRecord(ctx: ServiceContext, id: string, input: UomValues): Promise<Uom> {
  return savingCode(input.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      const changes = changedFields(before, input);
      if (!changes) return toUom(before);
      await assertDecimalsChange(t, before, input.decimals);
      const row = await updateUom(t, id, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.uom.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toUom(row);
    }),
  );
}

/** Deactivate / activate. Already in that state: no change, no audit row. */
export function setUomActive(ctx: ServiceContext, id: string, isActive: boolean): Promise<Uom> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toUom(before);
    const row = await updateUom(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.uom.activate' : 'masters.uom.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toUom(row);
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportUoms(
  ctx: ServiceContext,
  query: Pick<ListQuery<UomSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<UomRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allUoms(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.uom.export',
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
