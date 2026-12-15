import { defineWidgetView } from './widget-view';

export const pendingPurchaseOrdersView = defineWidgetView({
  id: 'pending-purchase-orders',
  rowHref: (id) => '/purchase/orders/' + id,
});
