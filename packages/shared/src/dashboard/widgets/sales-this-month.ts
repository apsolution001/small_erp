import { defineDashboardWidget } from '../widget-definition.js';

/** Posted sales invoices dated in the current month (India): value incl. GST, count, before GST. */
export const salesThisMonthWidget = defineDashboardWidget({
  id: 'sales-this-month',
  title: 'Sales this month',
  description: 'Posted sales invoices, including GST',
  kind: 'card',
  screen: 'sales.invoice',
  presets: ['owner', 'sales', 'accounts'],
});
