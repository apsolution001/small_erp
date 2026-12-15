import { defineWidgetView } from './widget-view';

export const todaysGrnsView = defineWidgetView({
  id: 'todays-grns',
  rowHref: (id) => '/purchase/receipts/' + id,
});
