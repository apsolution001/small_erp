import { defineDashboardWidget } from '../widget-definition.js';

/** What customers owe today (open invoices + opening balances), overdue part, advances. */
export const receivablesOutstandingWidget = defineDashboardWidget({
  id: 'receivables-outstanding',
  title: 'Receivables',
  description: 'Unpaid by customers as of today',
  kind: 'card',
  screen: 'accounts.outstanding',
  presets: ['owner', 'accounts'],
});
