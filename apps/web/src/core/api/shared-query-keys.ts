/**
 * Query-key prefixes that writes in many modules refresh. Kept here, not in the module that owns
 * the data, so shared code (`createDocumentApi`, the Excel import) and other modules can refresh
 * them without importing that module.
 */

/** The dashboard's figures, `[…, <widget id>]`. The user's layout has its own key, never refreshed here. */
export const DASHBOARD_WIDGETS_KEY = ['dashboard', 'widget'] as const;

/** Everything of the Inventory module: the stock reports, the low stock count, stock documents. */
export const INVENTORY_KEY = ['inventory'] as const;
