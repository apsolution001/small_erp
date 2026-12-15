import { currentMonth } from './dashboard-dates.js';
import { salesByMonth } from './sales-totals.repo.js';
import type { WidgetLoader } from './widget-loader.js';

/** Posted sales invoices dated in the current month: total incl. GST, count, before GST. */
export const salesThisMonth: WidgetLoader<'sales-this-month'> = async (t, { today }) => {
  const month = currentMonth(today);
  const [row] = await salesByMonth(t, { dateFrom: month.first, dateTo: month.last });
  return {
    value: row?.total ?? '0.00',
    unit: 'money',
    details: [
      { label: 'Invoices', value: String(row?.invoices ?? 0), unit: 'count' },
      { label: 'Before GST', value: row?.taxable ?? '0.00', unit: 'money' },
    ],
  };
};
