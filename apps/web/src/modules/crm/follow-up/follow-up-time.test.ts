import { describe, expect, it } from 'vitest';
import {
  formatIndiaDateTime,
  fromIndiaDateTime,
  isOverdue,
  toIndiaDateTime,
} from './follow-up-time';

describe('India due time', () => {
  it('joins the date and time boxes with the +05:30 offset', () => {
    expect(toIndiaDateTime('2026-12-10', '10:30')).toBe('2026-12-10T10:30:00+05:30');
    expect(toIndiaDateTime('2026-12-10', '10:30:15')).toBe('2026-12-10T10:30:15+05:30');
  });

  it('sends nothing when the date or the time is missing', () => {
    expect(toIndiaDateTime('', '10:30')).toBe('');
    expect(toIndiaDateTime('2026-12-10', ' ')).toBe('');
  });

  it('reads the India wall clock of any offset, across midnight', () => {
    expect(fromIndiaDateTime('2026-12-10T05:00:00.000Z')).toEqual({
      date: '2026-12-10',
      time: '10:30',
    });
    expect(fromIndiaDateTime('2026-12-10T20:00:00Z')).toEqual({
      date: '2026-12-11',
      time: '01:30',
    });
    expect(fromIndiaDateTime('2026-12-10T10:30:00+05:30')).toEqual({
      date: '2026-12-10',
      time: '10:30',
    });
    expect(fromIndiaDateTime('not a date')).toEqual({ date: '', time: '' });
  });

  it('round-trips what the form sends', () => {
    const sent = toIndiaDateTime('2026-01-01', '00:15');
    expect(fromIndiaDateTime(sent)).toEqual({ date: '2026-01-01', time: '00:15' });
  });

  it('formats in India time whatever the browser zone', () => {
    expect(formatIndiaDateTime('2026-12-10T05:00:00.000Z')).toBe('10 Dec 2026, 10:30');
    expect(formatIndiaDateTime('garbage')).toBe('garbage');
  });

  it('marks only planned follow-ups past their due time as overdue', () => {
    const now = new Date('2026-12-10T06:00:00.000Z');
    expect(isOverdue({ status: 'PLANNED', dueAt: '2026-12-10T05:00:00.000Z' }, now)).toBe(true);
    expect(isOverdue({ status: 'PLANNED', dueAt: '2026-12-10T07:00:00.000Z' }, now)).toBe(false);
    expect(isOverdue({ status: 'DONE', dueAt: '2026-12-10T05:00:00.000Z' }, now)).toBe(false);
    expect(isOverdue({ status: 'CANCELLED', dueAt: '2026-12-01T05:00:00.000Z' }, now)).toBe(false);
  });
});
