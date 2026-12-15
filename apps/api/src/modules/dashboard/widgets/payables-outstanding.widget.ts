import { outstandingTotals } from './outstanding-totals.repo.js';
import type { WidgetLoader } from './widget-loader.js';

/** What the company owes suppliers today (the Outstanding report's Payable side), overdue, advances. */
export const payablesOutstanding: WidgetLoader<'payables-outstanding'> = async (t, { today }) => {
  const totals = await outstandingTotals(t, 'SUPPLIER', today);
  return {
    value: totals.balance,
    unit: 'money',
    details: [
      { label: 'Overdue', value: totals.overdue, unit: 'money' },
      { label: 'Open items', value: String(totals.openItems), unit: 'count' },
      { label: 'Advances paid', value: totals.onAccount, unit: 'money' },
    ],
  };
};
