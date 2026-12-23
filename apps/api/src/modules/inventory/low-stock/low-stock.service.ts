/**
 * Low Stock report (read only; contract `lowStockQuerySchema` / `lowStockResponseSchema` /
 * `lowStockCountSchema`). Rule in `low-stock.repo.ts`: ACTIVE items with a reorder level above 0
 * whose stock across all warehouses is below it; shortage = reorder level − total.
 *
 * The count feeds the menu badge; it needs `inventory.lowStock.view` like the list (the web hides
 * the badge without it). The export (all rows of the search) is audited; looking is not.
 */
import type { z } from 'zod';
import type { lowStockRowSchema } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import type { ListPage } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import {
  allLowStock,
  countLowStock,
  listLowStock,
  type LowStockExportQuery,
  type LowStockQuery,
  type LowStockRow,
} from './low-stock.repo.js';

export type LowStockAnswer = z.infer<typeof lowStockRowSchema>;

function supplierOf(row: LowStockRow): LowStockAnswer['defaultSupplier'] {
  const { supplierId: id, supplierCode: code, supplierName: name } = row;
  return id === null || code === null || name === null ? null : { id, code, name };
}

function toAnswer(row: LowStockRow): LowStockAnswer {
  return {
    item: {
      id: row.itemId,
      code: row.itemCode,
      name: row.itemName,
      uomCode: row.uomCode,
      uomDecimals: row.uomDecimals,
    },
    totalQty: row.totalQty,
    reorderLevel: row.reorderLevel,
    shortage: row.shortage,
    defaultSupplier: supplierOf(row),
    minOrderQty: row.minOrderQty,
    leadTimeDays: row.leadTimeDays,
  };
}

export async function lowStockPage(
  ctx: ServiceContext,
  query: LowStockQuery,
): Promise<ListPage<LowStockAnswer>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listLowStock(t, query));
  return { ...page, items: page.items.map(toAnswer) };
}

export async function lowStockCount(ctx: ServiceContext): Promise<{ count: number }> {
  const found = await withTenant(ctx.db, ctx.scope.companyId, (t) => countLowStock(t));
  return { count: found };
}

/** Every row of the search, audited as one export. */
export function exportLowStock(
  ctx: ServiceContext,
  query: LowStockExportQuery,
): Promise<LowStockRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allLowStock(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.lowStock.export',
      entityType: 'lowStock',
      changes: {
        filters: { q: query.q ?? null, sort: query.sort ?? null, dir: query.dir },
        rows: rows.length,
      },
    });
    return rows;
  });
}
