import { defineDashboardWidget } from '../widget-definition.js';

/** Open (not fully delivered/invoiced, not cancelled) sales orders: number, customer, date, amount. */
export const pendingSalesOrdersWidget = defineDashboardWidget({
  id: 'pending-sales-orders',
  title: 'Pending sales orders',
  description: 'Sales orders not yet fully delivered or invoiced',
  kind: 'list',
  screen: 'sales.order',
  presets: ['owner', 'sales'],
});
