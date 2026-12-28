/** `placeholderOptions`: what a dropdown shows while the next answer is on its way. */
import type { Option, OptionsResponse } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { placeholderOptions } from './options';

const ROD: Option = { id: 'rod', code: 'ITEM-0001', name: 'Steel rod', isActive: true };
const BOLT: Option = { id: 'bolt', code: 'ITEM-0002', name: 'Bolt', isActive: true };
const PREVIOUS: OptionsResponse = { items: [ROD, BOLT], truncated: true };
const MAIN = ['inventory', 'item-options', '', 'main'];
const YARD = ['inventory', 'item-options', '', 'yard'];

describe('placeholderOptions', () => {
  it('keeps the whole list while the user types in the same dropdown', () => {
    expect(placeholderOptions(PREVIOUS, [...MAIN, { q: 'st' }], MAIN, null)).toBe(PREVIOUS);
  });

  it('keeps only the chosen option after the source changed', () => {
    expect(placeholderOptions(PREVIOUS, [...MAIN, {}], YARD, BOLT.id)).toEqual({
      items: [BOLT],
      truncated: false,
    });
  });

  it('has nothing to show without a chosen option in the old list, or a first answer', () => {
    expect(placeholderOptions(PREVIOUS, [...MAIN, {}], YARD, null)).toBeUndefined();
    expect(placeholderOptions(PREVIOUS, [...MAIN, {}], YARD, 'pipe')).toBeUndefined();
    expect(placeholderOptions(undefined, undefined, MAIN, ROD.id)).toBeUndefined();
  });
});
