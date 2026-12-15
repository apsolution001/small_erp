import { defineDashboardWidget } from '../widget-definition.js';

/** Delivery challans dated today. */
export const todasChallansWidget = defineDashboardWidget({
  id: 'todays-challans',
  title: "Today's challans",
  description: 'Delivery challans posted today',
  kind: 'list',
  screen: 'sales.deliveryChallan',
  presets: ['sales', 'store'],
});
