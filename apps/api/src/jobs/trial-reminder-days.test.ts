/**
 * Which trial reminder belongs to a day (pure). A trial ending on 14 March 2027 started on
 * 1 March: day 7 is the 7th, day 11 the 11th, day 13 the 13th.
 */
import { describe, expect, it } from 'vitest';
import { dueTrialReminder, trialDay } from './trial-reminder-days.js';

const ENDS = '2027-03-14';

describe('positive cases', () => {
  it.each([
    ['2027-03-07', 'TRIAL_DAY_7'],
    ['2027-03-11', 'TRIAL_DAY_11'],
    ['2027-03-13', 'TRIAL_DAY_13'],
  ])('on %s the reminder is %s', (today, kind) => {
    expect(dueTrialReminder(ENDS, today)).toBe(kind);
  });

  it('counts the sign-up day as day 1 and the last day as day 14', () => {
    expect(trialDay(ENDS, '2027-03-01')).toBe(1);
    expect(trialDay(ENDS, ENDS)).toBe(14);
  });
});

describe('negative cases', () => {
  it.each(['2027-03-01', '2027-03-06'])('nothing is due before day 7 (%s)', (today) => {
    expect(dueTrialReminder(ENDS, today)).toBeNull();
  });

  it.each(['2027-03-15', '2027-04-01'])('nothing is due after the trial ended (%s)', (today) => {
    expect(dueTrialReminder(ENDS, today)).toBeNull();
  });
});

describe('edge cases', () => {
  it.each([
    ['2027-03-10', 'TRIAL_DAY_7'],
    ['2027-03-12', 'TRIAL_DAY_11'],
    [ENDS, 'TRIAL_DAY_13'],
  ])('on %s only the latest missed reminder (%s) is still due', (today, kind) => {
    expect(dueTrialReminder(ENDS, today)).toBe(kind);
  });

  it('works across a month and a year end', () => {
    // Trial 25 Dec 2026 – 7 Jan 2027: day 7 is 31 December.
    expect(dueTrialReminder('2027-01-07', '2026-12-31')).toBe('TRIAL_DAY_7');
    expect(dueTrialReminder('2027-01-07', '2026-12-30')).toBeNull();
  });
});
