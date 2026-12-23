/**
 * Stock on Hand report (read only; contract `stockOnHandQuerySchema` / `stockOnHandResponseSchema`).
 * Rules in `stock-on-hand.repo.ts`; in short: item × warehouse rows of the company with stock
 * (qty 0 rows are left out), filters item type, warehouse, below reorder level (item total across
 * all warehouses) and item code / name search. `belowReorder=false` means "no filter", the same as
 * leaving it out. Inactive items and warehouses still show: their stock is real.
 *
 * The export (all rows of the filters) is audited; looking is not.
 */
import type { z } from 'zod';
import type { stockOnHandRowSchema } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { toBinRef } from '../../../core/stock/bin-rules.js';
import type { ListPage } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import {
  allStockOnHand,
  listStockOnHand,
  type StockOnHandExportQuery,
  type StockOnHandQuery,
  type StockOnHandRow,
} from './stock-on-hand.repo.js';

export type StockOnHandAnswer = z.infer<typeof stockOnHandRowSchema>;

function toAnswer(row: StockOnHandRow): StockOnHandAnswer {
  return {
    item: {
      id: row.itemId,
      code: row.itemCode,
      name: row.itemName,
      uomCode: row.uomCode,
      uomDecimals: row.uomDecimals,
    },
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    bin: toBinRef(row),
    qty: row.qty,
    reorderLevel: row.reorderLevel,
    maxStockLevel: row.maxStockLevel,
    belowReorder: row.belowReorder,
    aboveMaximum: row.aboveMaximum,
  };
}

export async function stockOnHandPage(
  ctx: ServiceContext,
  query: StockOnHandQuery,
): Promise<ListPage<StockOnHandAnswer>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listStockOnHand(t, query));
  return { ...page, items: page.items.map(toAnswer) };
}

/** Every row of the filters, audited as one export. */
export function exportStockOnHand(
  ctx: ServiceContext,
  query: StockOnHandExportQuery,
): Promise<StockOnHandRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allStockOnHand(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockOnHand.export',
      entityType: 'stockOnHand',
      changes: {
        filters: {
          q: query.q ?? null,
          itemType: query.itemType ?? null,
          warehouseId: query.warehouseId ?? null,
          binId: query.binId ?? null,
          belowReorder: query.belowReorder ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
