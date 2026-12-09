/** The helpers shared by the inventory screens: post / filter errors and report quantities. */
import { describe, expect, it } from 'vitest';
import { ApiError, isApiError } from '@/core/api/api-error';
import { postLineErrors, withIssueMessages } from './inventory-errors';
import { formatMovementQty, formatStockQty } from './report-format';

const KG = { uomCode: 'KG', uomDecimals: 3 };
const NOS = { uomCode: 'NOS', uomDecimals: 0 };

function validationError(fields: { path: string; message: string }[]) {
  return new ApiError(400, 'validation_failed', 'Some fields are not valid.', { fields });
}

describe('postLineErrors', () => {
  it('keeps the first message of each line, by index', () => {
    const error = validationError([
      { path: 'lines.1.itemId', message: 'ROD already has opening stock in Main store.' },
      { path: 'lines.1.qty', message: 'Use at most 0 decimals.' },
      { path: 'lines.0', message: 'Line problem.' },
      { path: 'warehouseId', message: 'Warehouse is inactive.' },
    ]);
    expect(postLineErrors(error)).toEqual({
      0: 'Line problem.',
      1: 'ROD already has opening stock in Main store.',
    });
  });

  it('is empty for other errors and malformed details', () => {
    expect(postLineErrors(new ApiError(409, 'insufficient_stock', 'Not enough stock.'))).toEqual(
      {},
    );
    expect(postLineErrors(new ApiError(400, 'validation_failed', 'x', { fields: 'no' }))).toEqual(
      {},
    );
    expect(postLineErrors(new Error('boom'))).toEqual({});
  });
});

describe('withIssueMessages', () => {
  it('names each field problem, lines numbered from 1, and keeps code and details', () => {
    const error = validationError([
      { path: 'warehouseId', message: 'Warehouse is inactive.' },
      { path: 'lines.2.itemId', message: 'ROD already has stock movements.' },
      { path: 'lines.2.itemId', message: 'ROD already has stock movements.' },
    ]);
    const result = withIssueMessages(error);
    expect(isApiError(result)).toBe(true);
    if (!isApiError(result)) return;
    expect(result.message).toBe('Warehouse is inactive. Line 3: ROD already has stock movements.');
    expect(result.code).toBe('validation_failed');
    expect(result.status).toBe(400);
    expect(result.details).toBe(error.details);
  });

  it('returns any other error unchanged', () => {
    const shortage = new ApiError(409, 'insufficient_stock', 'Not enough stock.', {
      shortages: [],
    });
    expect(withIssueMessages(shortage)).toBe(shortage);
    const noFields = validationError([]);
    expect(withIssueMessages(noFields)).toBe(noFields);
    const plain = new Error('boom');
    expect(withIssueMessages(plain)).toBe(plain);
  });
});

describe('report quantities', () => {
  it("shows the quantity with the unit's decimals and code", () => {
    expect(formatStockQty('12.500', KG)).toBe('12.500 KG');
    expect(formatStockQty('10.000', NOS)).toBe('10 NOS');
    expect(formatStockQty('-2.000', NOS)).toBe('-2 NOS');
  });

  it('leaves a zero movement empty', () => {
    expect(formatMovementQty('0.000', KG)).toBe('');
    expect(formatMovementQty('0', NOS)).toBe('');
    expect(formatMovementQty('4.000', NOS)).toBe('4 NOS');
    expect(formatMovementQty('0.500', KG)).toBe('0.500 KG');
  });
});
