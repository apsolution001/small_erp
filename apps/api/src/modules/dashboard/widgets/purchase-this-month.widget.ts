import { currentMonth } from './dashboard-dates.js';
import { purchaseByMonth } from './purchase-totals.repo.js';
import type { WidgetLoader } from './widget-loader.js';

/** Posted purchase bills dated in the current month: total incl. GST, count, before GST. */
export const purchaseThisMonth: WidgetLoader<'purchase-this-month'> = async (t, { today }) => {
  const month = currentMonth(today);
  const [row] = await purchaseByMonth(t, { dateFrom: month.first, dateTo: month.last });
  return {
    value: row?.total ?? '0.00',
    unit: 'money',
    details: [
      { label: 'Bills', value: String(row?.bills ?? 0), unit: 'count' },
      { label: 'Before GST', value: row?.taxable ?? '0.00', unit: 'money' },
    ],
  };
};
