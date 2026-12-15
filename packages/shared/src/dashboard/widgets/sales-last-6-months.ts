import { defineDashboardWidget } from '../widget-definition.js';

/** Posted sales invoices per month, this month and the 5 before it (incl. GST). */
export const salesLast6MonthsWidget = defineDashboardWidget({
  id: 'sales-last-6-months',
  title: 'Sales, last 6 months',
  description: 'Posted sales invoices per month, including GST',
  kind: 'chart',
  screen: 'sales.invoice',
  presets: ['owner', 'sales'],
});
