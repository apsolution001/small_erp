import { countLowStock } from '../../inventory/low-stock/low-stock.repo.js';
import type { WidgetLoader } from './widget-loader.js';

/** How many items are below their reorder level: the Low Stock report's own count. */
export const lowStockCount: WidgetLoader<'low-stock-count'> = async (t) => ({
  value: String(await countLowStock(t)),
  unit: 'count',
  details: [],
});
