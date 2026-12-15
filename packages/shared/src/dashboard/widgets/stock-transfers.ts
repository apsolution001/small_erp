import { defineDashboardWidget } from '../widget-definition.js';

/** Posted stock transfers from the last 7 days. */
export const stockTransfersWidget = defineDashboardWidget({
  id: 'stock-transfers',
  title: 'Recent stock transfers',
  description: 'Transfers from the last 7 days',
  kind: 'list',
  screen: 'inventory.stockTransfer',
  presets: ['store'],
});
