import { defineDashboardWidget } from '../widget-definition.js';

/** The current user's open quotations: only SENT ones (drafts and cancelled are left out). */
export const myQuotationsWidget = defineDashboardWidget({
  id: 'my-quotations',
  title: 'My quotations',
  description: 'Only your sent quotations',
  kind: 'list',
  screen: 'sales.quotation',
  presets: ['sales'],
});
