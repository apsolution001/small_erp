/**
 * Calendar months for the dashboard widgets. Dates are `YYYY-MM-DD` text like every date of the API
 * ("today" is the calendar day in India, `todayInIndia`), so no time zone is involved.
 */
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const pad = (value: number) => String(value).padStart(2, '0');

export interface CalendarMonth {
  /** `2026-07` */
  readonly key: string;
  /** `Jul 2026` */
  readonly label: string;
  /** First day, `2026-07-01`. */
  readonly first: string;
  /** Last day, `2026-07-31`. */
  readonly last: string;
}

function monthOf(year: number, monthIndex: number): CalendarMonth {
  // Date.UTC normalizes a month index below 0 or above 11 into the right year.
  const start = new Date(Date.UTC(year, monthIndex, 1));
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return {
    key: `${String(y)}-${pad(m + 1)}`,
    label: `${MONTH_NAMES[m] ?? ''} ${String(y)}`,
    first: `${String(y)}-${pad(m + 1)}-01`,
    last: `${String(y)}-${pad(m + 1)}-${pad(lastDay)}`,
  };
}

/** The month `today` falls in. */
export function currentMonth(today: string): CalendarMonth {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return monthOf(year, month - 1);
}

/** The `count` months ending with the month of `today`, oldest first. */
export function lastMonths(today: string, count: number): CalendarMonth[] {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, index) => monthOf(year, month - count + index));
}

/** `day` (`YYYY-MM-DD`) moved by `days` calendar days (negative goes back), as `YYYY-MM-DD`. */
export function addDays(day: string, days: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  // Date.UTC normalizes a day of month outside the month into the right month and year.
  const moved = new Date(Date.UTC(year, month - 1, date + days));
  return `${String(moved.getUTCFullYear())}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}
