import { format } from 'date-fns';

/** Date and time of a record (created / updated), e.g. `09 Dec 2026, 14:05`. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : format(date, 'dd MMM yyyy, HH:mm');
}
