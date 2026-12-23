import { defineDashboardWidget } from '../widget-definition.js';

/** Activities (follow-ups) due today or overdue, not done. */
export const followUpsDueWidget = defineDashboardWidget({
  id: 'follow-ups-due',
  title: 'Activities due',
  description: 'Activities due today or overdue, not completed',
  kind: 'list',
  screen: 'crm.followUp',
  presets: ['sales'],
});
