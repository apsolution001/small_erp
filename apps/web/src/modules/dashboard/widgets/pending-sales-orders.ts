import { defineWidgetView } from './widget-view';

export const pendingSalesOrdersView = defineWidgetView({
  id: 'pending-sales-orders',
  rowHref: (id) => `/sales/orders/${id}`,
});
