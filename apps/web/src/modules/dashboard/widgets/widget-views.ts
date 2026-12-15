/**
 * Every widget's web view, one file each (`<id>.ts`, or `<id>.tsx` with a custom `Body`). Typed
 * `WidgetViews`: a catalogue widget without a view here does not compile.
 *
 * Recipe for a new widget (all layers): `packages/shared/src/dashboard/widget-catalogue.ts`.
 * Web step: add `widgets/<id>.ts` with `defineWidgetView({ id: '<id>' })` (+ `href` / `rowHref` /
 * `Body` only when needed) and ONE line below.
 */
import { lowStockCountView } from './low-stock-count';
import { payablesOutstandingView } from './payables-outstanding';
import { receivablesOutstandingView } from './receivables-outstanding';
import { salesLast6MonthsView } from './sales-last-6-months';
import { salesThisMonthView } from './sales-this-month';
import { purchaseThisMonthView } from './purchase-this-month';
import { pendingPurchaseOrdersView } from './pending-purchase-orders';
import { todaysGrnsView } from './todays-grns';
import { stockTransfersView } from './stock-transfers';
import { todaysProductionView } from './todays-production';
import { pendingSalesOrdersView } from './pending-sales-orders';
import { todasChallansView } from './todays-challans';
import { myQuotationsView } from './my-quotations';
import { followUpsDueView } from './follow-ups-due';
import { pipelineView } from './pipeline';
import type { WidgetViews } from './widget-view';

export const WIDGET_VIEWS: WidgetViews = {
  'sales-this-month': salesThisMonthView,
  'receivables-outstanding': receivablesOutstandingView,
  'payables-outstanding': payablesOutstandingView,
  'low-stock-count': lowStockCountView,
  'sales-last-6-months': salesLast6MonthsView,
  'purchase-this-month': purchaseThisMonthView,
  'pending-purchase-orders': pendingPurchaseOrdersView,
  'todays-grns': todaysGrnsView,
  'stock-transfers': stockTransfersView,
  'todays-production': todaysProductionView,
  'pending-sales-orders': pendingSalesOrdersView,
  'todays-challans': todasChallansView,
  'my-quotations': myQuotationsView,
  'follow-ups-due': followUpsDueView,
  pipeline: pipelineView,
};
