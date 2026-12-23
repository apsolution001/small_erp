/**
 * The document behind a stock ledger row: its type's name (`goodsReceipt` → "Goods Receipt", from
 * the shared `DOCUMENT_TYPES`) and, for types that have a screen, its View page and the permission
 * needed to open it. Pure, unit-tested.
 *
 * Stock is moved by GRN and purchase return (purchase), delivery challan and sales return (sales),
 * opening stock, adjustment and transfer (inventory) and the daily production entry (production).
 * A type without a screen yet shows its name and number, without a link.
 */
import { DOCUMENT_TYPES, type DocumentType, type PermissionKey } from '@erp/shared';
import { goodsReceiptPaths } from '@/modules/purchase/receipt/receipt.api';
import { dailyProductionPaths } from '@/modules/production/daily-production/daily-production.api';
import { purchaseReturnPaths } from '@/modules/purchase/return/return.api';
import { deliveryChallanPaths } from '@/modules/sales/delivery-challan/delivery-challan.api';
import { salesReturnPaths } from '@/modules/sales/sales-return/sales-return.api';
import { stockAdjustmentPaths } from '../adjustment/adjustment.api';
import { openingStockPaths } from '../opening-stock/opening-stock.api';
import { stockTransferPaths } from '../stock-transfer/stock-transfer.api';

interface DocumentPage {
  readonly permission: PermissionKey;
  readonly view: (id: string) => string;
}

const DOCUMENT_PAGES: Partial<Record<DocumentType, DocumentPage>> = {
  openingStock: { permission: 'inventory.openingStock.view', view: openingStockPaths.view },
  stockAdjustment: { permission: 'inventory.adjustment.view', view: stockAdjustmentPaths.view },
  stockTransfer: { permission: 'inventory.stockTransfer.view', view: stockTransferPaths.view },
  goodsReceipt: { permission: 'purchase.receipt.view', view: goodsReceiptPaths.view },
  purchaseReturn: { permission: 'purchase.return.view', view: purchaseReturnPaths.view },
  deliveryChallan: { permission: 'sales.deliveryChallan.view', view: deliveryChallanPaths.view },
  salesReturn: { permission: 'sales.return.view', view: salesReturnPaths.view },
  dailyProduction: {
    permission: 'production.dailyProduction.view',
    view: dailyProductionPaths.view,
  },
};

function isDocumentType(value: string): value is DocumentType {
  return Object.hasOwn(DOCUMENT_TYPES, value);
}

/** "Goods Receipt" for `goodsReceipt`; an unknown key is shown as it came (like the Excel export). */
export function documentTypeLabel(documentType: string): string {
  return isDocumentType(documentType) ? DOCUMENT_TYPES[documentType].label : documentType;
}

/** The View page of a ledger row's document, or `null` when its type has no screen. */
export function ledgerDocumentPage(
  documentType: string,
  documentId: string,
): { readonly to: string; readonly permission: PermissionKey } | null {
  const page = isDocumentType(documentType) ? DOCUMENT_PAGES[documentType] : undefined;
  return page === undefined ? null : { to: page.view(documentId), permission: page.permission };
}
