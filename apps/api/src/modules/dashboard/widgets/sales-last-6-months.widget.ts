import { lastMonths } from './dashboard-dates.js';
import { salesByMonth } from './sales-totals.repo.js';
import type { WidgetLoader } from './widget-loader.js';

const MONTHS = 6;

/** Posted sales invoices per month (incl. GST), this month and the 5 before; empty months are 0. */
export const salesLast6Months: WidgetLoader<'sales-last-6-months'> = async (t, { today }) => {
  const months = lastMonths(today, MONTHS);
  const first = months[0];
  const last = months[months.length - 1];
  if (!first || !last) return { unit: 'money', points: [] };
  const rows = await salesByMonth(t, { dateFrom: first.first, dateTo: last.last });
  const totals = new Map(rows.map((row) => [row.month, row.total]));
  return {
    unit: 'money',
    points: months.map((month) => ({
      key: month.key,
      label: month.label,
      value: totals.get(month.key) ?? '0.00',
    })),
  };
};
