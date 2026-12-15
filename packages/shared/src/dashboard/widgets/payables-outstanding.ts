import { defineDashboardWidget } from '../widget-definition.js';

/** What the company owes suppliers today (open bills + opening balances), overdue part, advances. */
export const payablesOutstandingWidget = defineDashboardWidget({
  id: 'payables-outstanding',
  title: 'Payables',
  description: 'Unpaid to suppliers as of today',
  kind: 'card',
  screen: 'accounts.outstanding',
  presets: ['owner', 'accounts'],
});
