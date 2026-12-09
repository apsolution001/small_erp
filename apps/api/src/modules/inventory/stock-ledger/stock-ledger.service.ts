/**
 * Stock Ledger report (read only; contract `stockLedgerQuerySchema` / `stockLedgerResponseSchema`):
 * - one item is required; it must be an item of the session's company (any status: history of an
 *   inactive item stays readable). Unknown or another company's item → field error on `itemId`;
 * - optional warehouse (same rule, field error on `warehouseId`) and date range (`dateFrom` after
 *   `dateTo` → field error on `dateTo`);
 * - `openingBalance` = balance of the item (+ warehouse) before `dateFrom` (0 without one); each
 *   row's `balance` is the running balance after it (see `stock-ledger.repo.ts`);
 * - the export (all rows of the filters) is audited; looking is not.
 */
import { DOCUMENT_TYPES, type DocumentType } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findWarehouseReference } from '../../masters/warehouse/warehouse.repo.js';
import { assertDateRange } from '../stock-document-rules.js';
import {
  allLedgerRows,
  findLedgerItem,
  listLedgerRows,
  openingBalanceOf,
  type LedgerItem,
  type StockLedgerExportQuery,
  type StockLedgerFilter,
  type StockLedgerQuery,
  type StockLedgerRow,
} from './stock-ledger.repo.js';

export interface StockLedgerRowAnswer {
  id: string;
  postingDate: string;
  documentType: string;
  documentId: string;
  documentNumber: string | null;
  warehouse: { id: string; code: string; name: string };
  qtyIn: string;
  qtyOut: string;
  balance: string;
}

export interface StockLedgerAnswer {
  item: LedgerItem;
  openingBalance: string;
  items: StockLedgerRowAnswer[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StockLedgerExport {
  item: LedgerItem;
  openingBalance: string;
  filter: StockLedgerFilter;
  rows: StockLedgerRow[];
}

/** "Goods Receipt" for `goodsReceipt`; an unknown key is shown as it is. */
export function documentTypeLabel(documentType: string): string {
  return Object.hasOwn(DOCUMENT_TYPES, documentType)
    ? DOCUMENT_TYPES[documentType as DocumentType].label
    : documentType;
}

function toRowAnswer(row: StockLedgerRow): StockLedgerRowAnswer {
  return {
    id: row.id,
    postingDate: row.postingDate,
    documentType: row.documentType,
    documentId: row.documentId,
    documentNumber: row.documentNumber,
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    qtyIn: row.qtyIn,
    qtyOut: row.qtyOut,
    balance: row.balance,
  };
}

/** The item (and warehouse, when given) must belong to the company; checked in one pass. */
async function checkedItem(t: TenantTx, filter: StockLedgerFilter): Promise<LedgerItem> {
  const item = await findLedgerItem(t, filter.itemId);
  const warehouse =
    filter.warehouseId === undefined ? true : await findWarehouseReference(t, filter.warehouseId);
  const issues: FieldIssue[] = [];
  if (!item) {
    issues.push({
      path: 'itemId',
      code: 'reference_not_found',
      message: 'Item not found. Choose one from the list.',
    });
  }
  if (!warehouse) {
    issues.push({
      path: 'warehouseId',
      code: 'reference_not_found',
      message: 'Warehouse not found. Choose one from the list.',
    });
  }
  if (!item || issues.length > 0) throw fieldErrors(issues);
  return item;
}

function filterOf(query: StockLedgerExportQuery): StockLedgerFilter {
  return {
    itemId: query.itemId,
    warehouseId: query.warehouseId,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
  };
}

export function stockLedgerPage(
  ctx: ServiceContext,
  query: StockLedgerQuery,
): Promise<StockLedgerAnswer> {
  assertDateRange(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const item = await checkedItem(t, query);
    const openingBalance = await openingBalanceOf(t, query);
    const page = await listLedgerRows(t, query, openingBalance);
    return { ...page, item, openingBalance, items: page.items.map(toRowAnswer) };
  });
}

/** Every row of the filters with the opening balance, audited as one export. */
export function exportStockLedger(
  ctx: ServiceContext,
  query: StockLedgerExportQuery,
): Promise<StockLedgerExport> {
  assertDateRange(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const item = await checkedItem(t, query);
    const openingBalance = await openingBalanceOf(t, query);
    const rows = await allLedgerRows(t, query, openingBalance);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockLedger.export',
      entityType: 'stockLedger',
      entityId: item.id,
      changes: {
        filters: {
          itemId: query.itemId,
          warehouseId: query.warehouseId ?? null,
          dateFrom: query.dateFrom ?? null,
          dateTo: query.dateTo ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return { item, openingBalance, filter: filterOf(query), rows };
  });
}
