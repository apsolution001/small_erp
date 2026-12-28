/**
 * Warehouse business rules (copy of the UOM reference service):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - the code is auto-suggested (`WH-0001`) but editable; a duplicate (any case) is a field error
 *   on `code`;
 * - an inactive warehouse is "do not use for new work": never deleted, refused when newly selected
 *   (`findWarehouseReference` + `assertActiveReferences`), still shown by name on old records;
 * - another company's id is simply "not found" (404);
 * - "Uses bins" is fixed once any stock has moved in the warehouse (`assertBinSwitch`);
 * - a warehouse holding stock can't be deactivated (the stock would be stuck). For both rules the
 *   row is locked `FOR UPDATE` and postings share-lock their warehouses, so no stock can arrive
 *   between the check and the change.
 */
import type { OptionsResponse, Warehouse } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import {
  allWarehouses,
  findWarehouse,
  insertWarehouse,
  listWarehouses,
  nextWarehouseCode,
  updateWarehouse,
  WAREHOUSE_CODE_UNIQUE,
  warehouseHasStock,
  warehouseHasStockHistory,
  warehouseOptions,
  type WarehouseRow,
  type WarehouseSort,
  type WarehouseValues,
} from './warehouse.repo.js';

const ENTITY = 'warehouse';
const NOT_FOUND = 'This warehouse was not found. It may have been removed.';

export function toWarehouse(row: WarehouseRow): Warehouse {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    address: row.address,
    usesBins: row.usesBins,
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
      message: `Code ${code} is already used by another warehouse. Use a different code.`,
    },
  ]);
}

/** Runs a write; a clash on the code's unique index becomes a field error. */
async function savingCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, WAREHOUSE_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

/**
 * "Uses bins" is fixed, both ways, once the warehouse has stock history: cancelling an old document
 * puts stock back exactly where it was, which the new setting would have no place for. Called with
 * the warehouse row locked.
 */
async function assertBinSwitch(t: TenantTx, id: string): Promise<void> {
  if (!(await warehouseHasStockHistory(t, id))) return;
  throw fieldErrors([
    {
      path: 'usesBins',
      code: 'warehouse_has_history',
      message:
        'This warehouse already has stock history, so "Uses bins" can\'t be changed. Create a new warehouse and transfer the stock to it.',
    },
  ]);
}

async function existing(t: TenantTx, id: string): Promise<WarehouseRow> {
  const row = await findWarehouse(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

export async function listWarehousePage(
  ctx: ServiceContext,
  query: ListQuery<WarehouseSort>,
): Promise<ListPage<Warehouse>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listWarehouses(t, query));
  return { ...page, items: page.items.map(toWarehouse) };
}

export function listWarehouseOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => warehouseOptions(t, query));
}

/** The suggested code for a new warehouse (read only; not audited). */
export async function suggestWarehouseCode(ctx: ServiceContext): Promise<{ code: string }> {
  const code = await withTenant(ctx.db, ctx.scope.companyId, (t) => nextWarehouseCode(t));
  return { code };
}

export async function getWarehouse(ctx: ServiceContext, id: string): Promise<Warehouse> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findWarehouse(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toWarehouse(row);
}

export function createWarehouse(ctx: ServiceContext, input: WarehouseValues): Promise<Warehouse> {
  return savingCode(input.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const row = await insertWarehouse(t, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.warehouse.create',
        entityType: ENTITY,
        entityId: row.id,
        changes: createdFields({
          code: row.code,
          name: row.name,
          address: row.address,
          usesBins: row.usesBins,
        }),
      });
      return toWarehouse(row);
    }),
  );
}

export function updateWarehouseRecord(
  ctx: ServiceContext,
  id: string,
  input: WarehouseValues,
): Promise<Warehouse> {
  return savingCode(input.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      const changes = changedFields(before, input);
      if (!changes) return toWarehouse(before);
      if (before.usesBins !== input.usesBins) await assertBinSwitch(t, id);
      const row = await updateWarehouse(t, id, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.warehouse.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toWarehouse(row);
    }),
  );
}

/** Deactivate / activate. One holding stock can't be deactivated. Same state: no change. */
export function setWarehouseActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<Warehouse> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toWarehouse(before);
    if (!isActive && (await warehouseHasStock(t, id))) {
      throw new AppError(
        'not_allowed',
        `Warehouse ${before.code} holds stock, so it can't be deactivated. Transfer the stock to another warehouse first.`,
      );
    }
    const row = await updateWarehouse(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.warehouse.activate' : 'masters.warehouse.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toWarehouse(row);
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportWarehouses(
  ctx: ServiceContext,
  query: Pick<ListQuery<WarehouseSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<WarehouseRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allWarehouses(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.warehouse.export',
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
