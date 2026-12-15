import { outstandingTotals } from './outstanding-totals.repo.js';
import type { WidgetLoader } from './widget-loader.js';

/** What customers owe today (the Outstanding report's Receivable side), overdue part, advances. */
export const receivablesOutstanding: WidgetLoader<'receivables-outstanding'> = async (
  t,
  { today },
) => {
  const totals = await outstandingTotals(t, 'CUSTOMER', today);
  return {
    value: totals.balance,
    unit: 'money',
    details: [
      { label: 'Overdue', value: totals.overdue, unit: 'money' },
      { label: 'Open items', value: String(totals.openItems), unit: 'count' },
      { label: 'Advances received', value: totals.onAccount, unit: 'money' },
    ],
  };
};
