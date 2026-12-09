/**
 * Follow-up due times are India time (IST, UTC+05:30, no daylight saving). The form has a date and
 * a time box; the API takes and returns ISO date-times with an offset. Every conversion goes
 * through IST explicitly, so the screen is right whatever the browser's time zone is. Pure,
 * unit-tested.
 */
import { format } from 'date-fns';

export const INDIA_OFFSET = '+05:30';
const INDIA_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM = /^\d{2}:\d{2}$/;
const TIME_HH_MM_SS = /^\d{2}:\d{2}:\d{2}$/;

/**
 * The `dueAt` sent to the API, e.g. `2026-12-10T10:30:00+05:30`. A missing date or time sends `''`
 * (the backend answers "Enter the due date and time."); anything else malformed is sent as typed
 * for the backend to refuse.
 */
export function toIndiaDateTime(date: string, time: string): string {
  const day = date.trim();
  const clock = time.trim();
  if (day === '' || clock === '') return '';
  const seconds = TIME_HH_MM.test(clock) ? `${clock}:00` : clock;
  return `${day}T${seconds}${INDIA_OFFSET}`;
}

/** The IST wall clock of an ISO date-time: `{ date: 'YYYY-MM-DD', time: 'HH:mm' }`. */
export function fromIndiaDateTime(iso: string): { date: string; time: string } {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return { date: '', time: '' };
  // Shifting by the fixed IST offset and reading the UTC fields gives the IST wall clock.
  const shifted = new Date(ms + INDIA_OFFSET_MS).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

/** `10 Dec 2026, 10:30` in India time; the raw text when it is not a date-time. */
export function formatIndiaDateTime(iso: string): string {
  const { date, time } = fromIndiaDateTime(iso);
  if (!DATE.test(date) || !(TIME_HH_MM.test(time) || TIME_HH_MM_SS.test(time))) return iso;
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  // A local Date holding the IST wall clock, only to format it (never compared or sent).
  return format(new Date(year, month - 1, day, hours, minutes), 'dd MMM yyyy, HH:mm');
}

/** A planned follow-up whose due time has passed. */
export function isOverdue(
  followUp: { status: string; dueAt: string },
  now: Date = new Date(),
): boolean {
  if (followUp.status !== 'PLANNED') return false;
  const due = Date.parse(followUp.dueAt);
  return !Number.isNaN(due) && due < now.getTime();
}
