import { defineDashboardWidget } from '../widget-definition.js';

/** How many active items are below their reorder level (the Low Stock report's rule). */
export const lowStockCountWidget = defineDashboardWidget({
  id: 'low-stock-count',
  title: 'Low stock',
  description: 'Items below their reorder level',
  kind: 'card',
  screen: 'inventory.lowStock',
  presets: ['owner', 'store', 'production'],
});
