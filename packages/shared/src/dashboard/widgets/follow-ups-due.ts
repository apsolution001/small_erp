import { defineDashboardWidget } from '../widget-definition.js';

/** Follow-ups due today or overdue, not done. */
export const followUpsDueWidget = defineDashboardWidget({
  id: 'follow-ups-due',
  title: 'Follow-ups due',
  description: 'Follow-ups due today or overdue, not completed',
  kind: 'list',
  screen: 'crm.followUp',
  presets: ['sales'],
});
