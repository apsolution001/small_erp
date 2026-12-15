import { defineWidgetView } from './widget-view';

export const myQuotationsView = defineWidgetView({
  id: 'my-quotations',
  rowHref: (id) => `/sales/quotations/${id}`,
});
