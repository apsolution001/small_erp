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
import type { WidgetLoaders } from './widget-loader.js';

export const WIDGET_LOADERS: WidgetLoaders = {
  'sales-this-month': salesThisMonth,
  'receivables-outstanding': receivablesOutstanding,
  'payables-outstanding': payablesOutstanding,
  'low-stock-count': lowStockCount,
  'sales-last-6-months': salesLast6Months,
};
