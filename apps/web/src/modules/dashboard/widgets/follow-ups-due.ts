import { defineWidgetView } from './widget-view';

export const followUpsDueView = defineWidgetView({
  id: 'follow-ups-due',
  rowHref: (id) => `/crm/follow-ups/${id}`,
});
