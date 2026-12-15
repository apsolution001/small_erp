import { defineDashboardWidget } from '../widget-definition.js';

/** Opportunities value by stage (open stages only). */
export const pipelineWidget = defineDashboardWidget({
  id: 'pipeline',
  title: 'Pipeline',
  description: 'Opportunity value by stage',
  kind: 'chart',
  screen: 'crm.opportunity',
  presets: ['owner', 'sales'],
});
