import { GST_RATES, INDIAN_STATES, ITEM_TYPES } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { listOptions, recordOptions } from './select-options';

describe('select options from the backend constants', () => {
  it('builds options from a fixed record, in its order', () => {
    expect(recordOptions(ITEM_TYPES)).toEqual([
      { value: 'RM', label: 'Raw material' },
      { value: 'FG', label: 'Finished good' },
      { value: 'SCRAP', label: 'Scrap' },
    ]);
  });

  it('can show the key with the label (state codes)', () => {
    expect(recordOptions(INDIAN_STATES, { withKey: true })).toContainEqual({
      value: '27',
      label: '27 — Maharashtra',
    });
  });

  it('builds options from a list, values as strings', () => {
    expect(listOptions(GST_RATES, (rate) => `${String(rate)}%`)).toEqual([
      { value: '0', label: '0%' },
      { value: '5', label: '5%' },
      { value: '12', label: '12%' },
      { value: '18', label: '18%' },
      { value: '28', label: '28%' },
      { value: '40', label: '40%' },
    ]);
    expect(listOptions(['a'])).toEqual([{ value: 'a', label: 'a' }]);
  });
});
