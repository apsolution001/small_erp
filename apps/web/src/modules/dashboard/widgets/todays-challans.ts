import { defineWidgetView } from './widget-view';

export const todasChallansView = defineWidgetView({
  id: 'todays-challans',
  rowHref: (id) => `/sales/delivery-challans/${id}`,
});
