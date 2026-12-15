import { defineWidgetView } from './widget-view';

/** Opens the Outstanding report on its Receivable (customers) side. */
export const receivablesOutstandingView = defineWidgetView({
  id: 'receivables-outstanding',
  href: '/accounts/outstanding?partyType=CUSTOMER',
});
