/** The home page demo: stock and money move together, and stock never goes below zero. */
import { describe, expect, it } from 'vitest';
import { act, firstState, nextAction, periodOf, type DemoAction } from './business';

const run = (...actions: DemoAction[]) =>
  actions.reduce((state, action) => act(state, action, '1226'), firstState('1226'));

describe('demo business', () => {
  it('opens with one purchase in the book', () => {
    expect(run()).toMatchObject({ wood: 100, chairs: 0, owed: 0, received: 0 });
    expect(run().entries[0]?.document).toBe('GRN-1226-0000');
  });

  it('buy, make, sell and get paid', () => {
    expect(run('make')).toMatchObject({ wood: 60, chairs: 10 });
    expect(run('make', 'sell')).toMatchObject({ chairs: 5, owed: 7080 });
    expect(run('make', 'sell', 'collect')).toMatchObject({ owed: 0, received: 7080 });
  });

  it('numbers each kind of document on its own and keeps the newest lines', () => {
    const state = run('buy', 'make', 'sell', 'sell', 'collect');
    expect(state.entries.map((entry) => entry.document)).toEqual([
      'RCP-1226-0000',
      'INV-1226-0001',
      'INV-1226-0000',
      'PRD-1226-0000',
    ]);
  });

  it('refuses instead of going below zero, and changes nothing', () => {
    const before = run('make', 'make');
    const after = act(before, 'make', '1226');
    expect(after).toEqual({
      ...before,
      refusal: expect.stringContaining('Only 20 wood') as string,
    });
    expect(run('sell').refusal).toContain('Make chairs first');
    expect(run('collect').refusal).toContain('Sell first');
    expect(act(after, 'buy', '1226').refusal).toBeNull();
  });

  it('points to the next step of the loop', () => {
    expect(nextAction(run())).toBe('make');
    expect(nextAction(run('make'))).toBe('sell');
    expect(nextAction(run('make', 'sell'))).toBe('collect');
    expect(nextAction(run('make', 'make', 'sell', 'sell', 'sell', 'sell', 'collect'))).toBe('buy');
  });
});

it('periodOf is month and year', () => {
  expect(periodOf(new Date(2026, 11, 30))).toBe('1226');
  expect(periodOf(new Date(2027, 0, 1))).toBe('0127');
});
