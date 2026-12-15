import { defineDashboardWidget } from '../widget-definition.js';

/** Posted purchase bills dated in the current month (India): value incl. GST, count, before GST. */
export const purchaseThisMonthWidget = defineDashboardWidget({
  id: 'purchase-this-month',
  title: 'Purchase this month',
  description: 'Posted purchase bills, including GST',
  kind: 'card',
  screen: 'purchase.bill',
  presets: ['owner', 'accounts'],
});
