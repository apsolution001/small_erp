/**
 * Bin business rules (REMAINING-WORK item 9, ERP standard; master pattern of `masters/warehouse`):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - the warehouse must be an ACTIVE warehouse of the company when the bin is created, and never
 *   changes afterwards (its stock sits there): a different `warehouseId` on edit is a field error;
 * - the code is unique within the warehouse (any case): a duplicate is a field error on `code`;
 * - a bin holding stock can't be deactivated (the bin row is locked `FOR UPDATE`, and postings
 *   share-lock the bins they use, so no stock can arrive between the check and the switch);
 * - like every master, bins are never deleted: an unused bin is deactivated;
 * - another company's id is simply "not found" (404).
 */
import type { Bin, BinOptionsResponse } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { findWarehouse, findWarehouseReference } from '../../masters/warehouse/warehouse.repo.js';
import {
  allBins,
  BIN_CODE_UNIQUE,
  binHasStock,
  binOptions,
  findBin,
  insertBin,
  listBins,
  updateBin,
  type BinExportQuery,
  type BinListQuery,
  type BinRow,
  type BinValues,
} from './bin.repo.js';

const ENTITY = 'bin';
const NOT_FOUND = 'This bin was not found. It may have been removed.';

export function toBin(row: BinRow): Bin {
  return {
    id: row.id,
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    code: row.code,
    name: row.name,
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
      message: `Code ${code} is already used by another bin of this warehouse. Use a different code.`,
    },
  ]);
}

/** Runs a write; a clash on the code's unique index becomes a field error. */
async function savingCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, BIN_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<BinRow> {
  const row = await findBin(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function loaded(t: TenantTx, id: string): Promise<Bin> {
  const row = await findBin(t, id);
  if (!row) throw new Error(`Bin ${id} vanished inside its own transaction`);
  return toBin(row);
}

export async function listBinPage(
  ctx: ServiceContext,
  query: BinListQuery,
): Promise<ListPage<Bin>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listBins(t, query));
  return { ...page, items: page.items.map(toBin) };
}

/** The warehouse's active bins and whether it uses bins (unknown warehouse: no bins). */
export function listBinOptions(
  ctx: ServiceContext,
  query: { warehouseId: string; q?: string | undefined; include?: string | undefined },
): Promise<BinOptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const warehouse = await findWarehouse(t, query.warehouseId);
    if (!warehouse) return { items: [], truncated: false, usesBins: false };
    const options = await binOptions(t, query);
    return { ...options, usesBins: warehouse.usesBins };
  });
}

export function getBin(ctx: ServiceContext, id: string): Promise<Bin> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findBin(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    return toBin(row);
  });
}

export function createBin(ctx: ServiceContext, input: BinValues): Promise<Bin> {
  return savingCode(input.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      await assertActiveReferences([
        {
          path: 'warehouseId',
          label: 'Warehouse',
          id: input.warehouseId,
          load: (id) => findWarehouseReference(t, id),
        },
      ]);
      const id = await insertBin(t, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'inventory.bin.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields({ ...input }),
      });
      return loaded(t, id);
    }),
  );
}

export function updateBinRecord(ctx: ServiceContext, id: string, input: BinValues): Promise<Bin> {
  return savingCode(input.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      if (input.warehouseId !== before.warehouseId) {
        throw fieldErrors([
          {
            path: 'warehouseId',
            code: 'warehouse_fixed',
            message: `A bin stays in its warehouse (${before.warehouseCode}). Create a new bin in the other warehouse.`,
          },
        ]);
      }
      const values = { code: input.code, name: input.name };
      const changes = changedFields({ code: before.code, name: before.name }, values);
      if (!changes) return toBin(before);
      await updateBin(t, id, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'inventory.bin.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return loaded(t, id);
    }),
  );
}

/** Deactivate / activate. A bin holding stock can't be deactivated. Same state: no change. */
export function setBinActive(ctx: ServiceContext, id: string, isActive: boolean): Promise<Bin> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toBin(before);
    if (!isActive && (await binHasStock(t, id))) {
      throw new AppError(
        'not_allowed',
        `Bin ${before.code} holds stock, so it can't be deactivated. Move the stock to another bin first.`,
      );
    }
    await updateBin(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'inventory.bin.activate' : 'inventory.bin.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return loaded(t, id);
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportBins(ctx: ServiceContext, query: BinExportQuery): Promise<BinRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allBins(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.bin.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status,
          warehouseId: query.warehouseId ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
