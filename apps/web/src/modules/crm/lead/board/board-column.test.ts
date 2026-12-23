import type { Lead } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { sumAmounts, summarizeBoardColumn } from './board-column';

function card(id: string, expectedValue: string): Lead {
  return {
    id,
    title: null,
    personName: `Person ${id}`,
    companyName: null,
    mobile: null,
    email: null,
    source: 'PHONE',
    stage: { id: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a', name: 'New', kind: 'OPEN' },
    customer: null,
    expectedValue,
    expectedCloseDate: null,
    assignedTo: null,
    notes: null,
    closedAt: null,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
  };
}

describe('sumAmounts', () => {
  it('adds amounts sent as text exactly (no floating-point error)', () => {
    expect(sumAmounts(['0.10', '0.20'])).toBe('0.30');
    expect(sumAmounts(['125000.50', '1', '2.5'])).toBe('125004.00');
    expect(sumAmounts(['9999999999999.99', '0.01'])).toBe('10000000000000.00');
  });

  it('is 0.00 for no amounts and keeps more decimals when one has them', () => {
    expect(sumAmounts([])).toBe('0.00');
    expect(sumAmounts(['1.005', '1'])).toBe('2.005');
    expect(sumAmounts([' 7 '])).toBe('7.00');
  });

  it('throws on text that is not an amount (a contract break)', () => {
    expect(() => sumAmounts(['-1'])).toThrow();
    expect(() => sumAmounts(['abc'])).toThrow();
    expect(() => sumAmounts(['1e3'])).toThrow();
  });
});

describe('summarizeBoardColumn', () => {
  it('merges the loaded pages without duplicates, with the latest total and the loaded value', () => {
    const summary = summarizeBoardColumn([
      { items: [card('a', '100'), card('b', '50.25')], total: 3 },
      // `b` shifted from page 1 to page 2 between the two loads.
      { items: [card('b', '50.25'), card('c', '10')], total: 3 },
    ]);
    expect(summary.cards.map((lead) => lead.id)).toEqual(['a', 'b', 'c']);
    expect(summary).toMatchObject({ total: 3, loadedValue: '160.25', complete: true });
  });

  it('is incomplete while fewer cards are loaded than the stage holds', () => {
    const summary = summarizeBoardColumn([{ items: [card('a', '100')], total: 51 }]);
    expect(summary).toMatchObject({ total: 51, loadedValue: '100.00', complete: false });
  });

  it('an empty column (or no page yet) is complete with value 0.00', () => {
    expect(summarizeBoardColumn([{ items: [], total: 0 }])).toEqual({
      cards: [],
      total: 0,
      loadedValue: '0.00',
      complete: true,
    });
    expect(summarizeBoardColumn([])).toMatchObject({ total: 0, complete: true });
  });
});
