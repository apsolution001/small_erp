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
import type { WidgetViews } from './widget-view';

export const WIDGET_VIEWS: WidgetViews = {
  'sales-this-month': salesThisMonthView,
  'receivables-outstanding': receivablesOutstandingView,
  'payables-outstanding': payablesOutstandingView,
  'low-stock-count': lowStockCountView,
  'sales-last-6-months': salesLast6MonthsView,
};
