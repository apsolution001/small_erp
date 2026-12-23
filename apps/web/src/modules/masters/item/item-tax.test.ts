import { describe, expect, it } from 'vitest';
import { gstRateForTaxType, isHsnMissing, itemGstRateOptions, itemTaxTypeLabel } from './item-tax';

const labels = (savedRate: number | null) =>
  itemGstRateOptions(savedRate).map((option) => option.label);

describe('itemGstRateOptions', () => {
  it("offers only today's rates to a new item, or to one saved with a current rate", () => {
    expect(itemGstRateOptions(null)).toEqual([
      { value: '0', label: '0%' },
      { value: '5', label: '5%' },
      { value: '18', label: '18%' },
      { value: '40', label: '40%' },
    ]);
    expect(labels(18)).toEqual(labels(null));
    expect(labels(0)).toEqual(labels(null));
  });

  it('adds the old rate an item was saved with, marked and in order, but not the other one', () => {
    expect(labels(12)).toEqual(['0%', '5%', '12% (old rate)', '18%', '40%']);
    expect(labels(28)).toEqual(['0%', '5%', '18%', '28% (old rate)', '40%']);
    expect(itemGstRateOptions(28)).toContainEqual({ value: '28', label: '28% (old rate)' });
  });
});

describe('gstRateForTaxType', () => {
  it('is 0 for every type but Taxable, which starts unchosen', () => {
    expect(['NIL_RATED', 'EXEMPT', 'NON_GST'].map(gstRateForTaxType)).toEqual(['0', '0', '0']);
    expect(gstRateForTaxType('TAXABLE')).toBe('');
  });
});

describe('isHsnMissing', () => {
  it.each(['', '  ', null, undefined])('a taxable item with %j: yes', (hsnCode) => {
    expect(isHsnMissing('TAXABLE', hsnCode)).toBe(true);
  });

  it('not with a code, and not for a type without GST', () => {
    expect(isHsnMissing('TAXABLE', '7208')).toBe(false);
    expect(isHsnMissing('EXEMPT', '')).toBe(false);
  });
});

it('itemTaxTypeLabel shows the fixed list text', () => {
  expect(itemTaxTypeLabel('NIL_RATED')).toBe('Nil-rated');
  expect(itemTaxTypeLabel('NON_GST')).toBe('Non-GST');
});
