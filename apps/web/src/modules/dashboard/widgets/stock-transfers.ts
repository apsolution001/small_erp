import { defineWidgetView } from './widget-view';

export const stockTransfersView = defineWidgetView({
  id: 'stock-transfers',
  rowHref: (id) => '/inventory/stock-transfers/' + id,
});
