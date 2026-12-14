import { describe, expect, it } from 'vitest';
import { isAppError } from '../http/app-error.js';
import {
  BALANCE_NOT_NEGATIVE_CHECK,
  insufficientStockError,
  translateBalanceError,
} from './stock-shortage.js';
import type { StockShortage } from './stock.types.js';

const shortage = (over: Partial<StockShortage> = {}): StockShortage => ({
  itemId: 'i',
  itemCode: 'ITEM-0001',
  itemName: 'Steel Rod',
  uom: 'KG',
  warehouseId: 'w',
  warehouseCode: 'WH-0001',
  warehouseName: 'Main Store',
  binId: null,
  binCode: null,
  available: '4.000',
  requested: '6.000',
  paths: ['lines.0'],
  ...over,
});

describe('insufficient_stock error', () => {
  it('names the item, the warehouse and the available quantity', () => {
    const error = insufficientStockError([shortage()]);
    expect(error.code).toBe('insufficient_stock');
    expect(error.statusCode).toBe(422);
    expect(error.message).toBe('Only 4 KG of Steel Rod in Main Store.');
    expect(error.details).toEqual({ shortages: [shortage()] });
  });

  it('names the bin when the warehouse uses bins', () => {
    const error = insufficientStockError([shortage({ binId: 'b', binCode: 'A-01-03' })]);
    expect(error.message).toBe('Only 4 KG of Steel Rod in Main Store, bin A-01-03.');
  });

  it('names at most three shortages, then counts the rest; details list all', () => {
    const list = ['A', 'B', 'C', 'D', 'E'].map((name) => shortage({ itemName: name }));
    const error = insufficientStockError(list);
    expect(error.message).toBe(
      'Only 4 KG of A in Main Store. Only 4 KG of B in Main Store. Only 4 KG of C in Main Store. And 2 more.',
    );
    expect((error.details?.shortages as unknown[]).length).toBe(5);
  });
});

describe('translateBalanceError (database safety net)', () => {
  it('turns the balance CHECK violation into insufficient_stock', () => {
    const pg = { code: '23514', constraint_name: BALANCE_NOT_NEGATIVE_CHECK };
    const translated = translateBalanceError(new Error('wrapped', { cause: pg }));
    expect(isAppError(translated) && translated.code === 'insufficient_stock').toBe(true);
  });

  it('leaves every other error unchanged', () => {
    const other = { code: '23514', constraint_name: 'some_other_ck' };
    expect(translateBalanceError(other)).toBe(other);
    const plain = new Error('x');
    expect(translateBalanceError(plain)).toBe(plain);
  });
});
