/**
 * How widget figures are shown. Figures travel as decimal text and are formatted as text (never
 * through a JavaScript number, so nothing is rounded): money with Indian grouping and 2 decimals,
 * counts with Indian grouping, quantities with up to 3 decimals.
 */
import type { WidgetValueUnit } from '@erp/shared';
import { formatAmount, formatQuantity } from '@/components/document/document-format';

export function formatWidgetValue(value: string, unit: WidgetValueUnit): string {
  switch (unit) {
    case 'money':
      return `₹${formatAmount(value)}`;
    case 'count':
      // formatAmount groups the digits; a count has no decimals to keep.
      return formatAmount(value).split('.')[0] ?? value;
    case 'quantity':
      return formatQuantity(value, 3);
  }
}

/** A chart bar's height: the figure as a number (only for drawing; labels use the text). */
export function chartNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const ZERO = /^-?0*(?:\.0*)?$/;

export function isZero(value: string): boolean {
  return ZERO.test(value.trim());
}
