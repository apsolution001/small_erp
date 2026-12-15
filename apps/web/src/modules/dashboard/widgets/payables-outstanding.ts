import { defineWidgetView } from './widget-view';

/** Opens the Outstanding report on its Payable (suppliers) side. */
export const payablesOutstandingView = defineWidgetView({
  id: 'payables-outstanding',
  href: '/accounts/outstanding?partyType=SUPPLIER',
});
