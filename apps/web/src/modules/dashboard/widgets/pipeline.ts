import { defineWidgetView } from './widget-view';

/** Lead (deal) value by open stage; the header opens the Leads pipeline board. */
export const pipelineView = defineWidgetView({ id: 'pipeline', href: '/crm/leads/board' });
