import { defineDashboardWidget } from '../widget-definition.js';

/** Posted goods receipts dated today. */
export const todaysGrnsWidget = defineDashboardWidget({
  id: 'todays-grns',
  title: "Today's goods receipts",
  description: 'Posted receipts from today',
  kind: 'list',
  screen: 'purchase.receipt',
  presets: ['store'],
});
