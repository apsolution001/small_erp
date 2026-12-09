/**
 * The example number shown next to each prefix: `PPP-MMYY-0000` (see the `document-numbering`
 * skill), with the given month (the screen passes today) and the first number of a month series.
 * Display only: the backend validates the prefix and builds real numbers.
 */
import { format } from 'date-fns';

/** Shown in place of the prefix while the input is empty. */
export const PREFIX_PLACEHOLDER = 'PPP';

/** The first number of every monthly series. */
const FIRST_SERIES_NUMBER = '0000';

/** `('inv', 9 Dec 2026)` → `INV-1226-0000`. The prefix is shown as the backend stores it. */
export function exampleDocumentNumber(prefix: string, date: Date): string {
  const shown = prefix.trim().toUpperCase();
  return `${shown === '' ? PREFIX_PLACEHOLDER : shown}-${format(date, 'MMyy')}-${FIRST_SERIES_NUMBER}`;
}
