import { defineDashboardWidget } from '../widget-definition.js';

/**
 * Posted daily production entries from today (owner, 2026-12-15): the number of entries, then the
 * top 5 finished goods produced today, each with its own quantity and UOM, largest first.
 */
export const todaysProductionWidget = defineDashboardWidget({
  id: 'todays-production',
  title: "Today's production",
  description: 'Posted entries from today and the top finished goods',
  kind: 'card',
  screen: 'production.dailyProduction',
  // Taller than a plain card: the headline plus up to 5 item rows.
  size: { h: 6, minH: 4 },
  presets: ['production'],
});
