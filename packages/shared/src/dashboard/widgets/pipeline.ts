import { defineDashboardWidget } from '../widget-definition.js';

/** Lead (deal) value by stage (open stages only). */
export const pipelineWidget = defineDashboardWidget({
  id: 'pipeline',
  title: 'Pipeline',
  description: 'Lead value by stage',
  kind: 'chart',
  screen: 'crm.lead',
  presets: ['owner', 'sales'],
});
