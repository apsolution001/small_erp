/**
 * Every widget's API loader, one file each (`<id>.widget.ts`). Typed `WidgetLoaders`: a catalogue
 * widget without a loader here does not compile. Recipe: `packages/shared/src/dashboard/
 * widget-catalogue.ts` (step 2).
 */
import { lowStockCount } from './low-stock-count.widget.js';
import { payablesOutstanding } from './payables-outstanding.widget.js';
import { receivablesOutstanding } from './receivables-outstanding.widget.js';
import { salesLast6Months } from './sales-last-6-months.widget.js';
import { salesThisMonth } from './sales-this-month.widget.js';
import { purchaseThisMonth } from './purchase-this-month.widget.js';
import { pendingPurchaseOrders } from './pending-purchase-orders.widget.js';
import { todaysGrns } from './todays-grns.widget.js';
import { stockTransfersLoader } from './stock-transfers.widget.js';
import { todaysProduction } from './todays-production.widget.js';
import { pendingSalesOrders } from './pending-sales-orders.widget.js';
import { todasChallans } from './todays-challans.widget.js';
import { myQuotations } from './my-quotations.widget.js';
import { followUpsDue } from './follow-ups-due.widget.js';
import { pipeline } from './pipeline.widget.js';
import type { WidgetLoaders } from './widget-loader.js';

export const WIDGET_LOADERS: WidgetLoaders = {
  'sales-this-month': salesThisMonth,
  'receivables-outstanding': receivablesOutstanding,
  'payables-outstanding': payablesOutstanding,
  'low-stock-count': lowStockCount,
  'sales-last-6-months': salesLast6Months,
  'purchase-this-month': purchaseThisMonth,
  'pending-purchase-orders': pendingPurchaseOrders,
  'todays-grns': todaysGrns,
  'stock-transfers': stockTransfersLoader,
  'todays-production': todaysProduction,
  'pending-sales-orders': pendingSalesOrders,
  'todays-challans': todasChallans,
  'my-quotations': myQuotations,
  'follow-ups-due': followUpsDue,
  pipeline: pipeline,
};
