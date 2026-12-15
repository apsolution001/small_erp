import { defineDashboardWidget } from '../widget-definition.js';

/** Open purchase orders: not fully received and not cancelled. */
export const pendingPurchaseOrdersWidget = defineDashboardWidget({
  id: 'pending-purchase-orders',
  title: 'Pending purchase orders',
  description: 'Open orders awaiting receipt',
  kind: 'list',
  screen: 'purchase.order',
  presets: ['owner', 'store'],
});
