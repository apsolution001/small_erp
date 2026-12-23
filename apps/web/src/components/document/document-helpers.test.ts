/** Pure parts of the shared document components: formatting, preview math, errors, list query. */
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { ApiError } from '@/core/api/api-error';
import { documentFormErrors, lineErrorTarget, stockShortages } from './document-errors';
import { formatAmount, formatDate, formatQuantity, todayIso } from './document-format';
import { LINE_FIELDS } from './document-lines';
import {
  documentListConfig,
  isIsoDate,
  isUuid,
  readUrlFilters,
  toDocumentListQuery,
  writeUrlFilters,
} from './document-list';
import { previewDocument, previewTaxMode, toGstLineInput } from './document-math';
import { purchaseOrderListQuerySchema } from '@erp/shared';

const ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';

describe('document-format', () => {
  it('gives today as YYYY-MM-DD in local time', () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(todayIso(new Date(2026, 11, 31, 0, 1))).toBe('2026-12-31');
  });

  it('formats a document date and leaves other text alone', () => {
    expect(formatDate('2026-12-09')).toBe('09 Dec 2026');
    expect(formatDate(null)).toBe('');
    expect(formatDate('soon')).toBe('soon');
  });

  it.each([
    ['0', '0.00'],
    ['5.5', '5.50'],
    ['999.99', '999.99'],
    ['1000', '1,000.00'],
    ['123456.7', '1,23,456.70'],
    ['1234567.50', '12,34,567.50'],
    ['9999999999999.99', '99,99,99,99,99,999.99'],
    ['abc', 'abc'],
  ])('formats the amount %j as %j (Indian grouping, exact)', (value, shown) => {
    expect(formatAmount(value)).toBe(shown);
  });

  it.each([
    ['10.000', 0, '10'],
    ['12.500', 2, '12.50'],
    ['12.500', 0, '12.5'],
    ['0.125', 0, '0.125'],
    ['7', 3, '7'],
  ])('shows the quantity %j with %i decimals as %j', (value, decimals, shown) => {
    expect(formatQuantity(value, decimals)).toBe(shown);
  });
});

describe('previewTaxMode', () => {
  it('splits only when both states are known', () => {
    expect(previewTaxMode('27', '27')).toBe('INTRA');
    expect(previewTaxMode('27', '29')).toBe('INTER');
    // The company has no state: the API treats every party as another state.
    expect(previewTaxMode(null, '27')).toBe('INTER');
    // Not known on this screen (no permission, loading): one GST figure.
    expect(previewTaxMode(undefined, '27')).toBeNull();
    expect(previewTaxMode('27', undefined)).toBeNull();
  });
});

describe('previewDocument', () => {
  const line = { qty: '10', rate: '100', discountPct: '10', gstRate: '18' };

  it('only counts a line when every input would pass the API', () => {
    expect(toGstLineInput(line)).toEqual({
      qty: '10',
      rate: '100',
      discountPct: '10',
      gstRate: '18',
    });
    expect(toGstLineInput({ ...line, qty: '' })).toBeNull();
    expect(toGstLineInput({ ...line, rate: '1.234' })).toBeNull();
    expect(toGstLineInput({ ...line, discountPct: '' })).toBeNull();
    expect(toGstLineInput({ ...line, discountPct: '101' })).toBeNull();
    expect(toGstLineInput({ ...line, gstRate: '' })).toBeNull();
    expect(toGstLineInput({ ...line, gstRate: '7' })).toBeNull();
  });

  it('splits the tax into CGST + SGST within the state', () => {
    const preview = previewDocument([line], 'INTRA');
    expect(preview.lines[0]).toMatchObject({
      taxableAmount: '900.00',
      cgstAmount: '81.00',
      sgstAmount: '81.00',
      lineTotal: '1062.00',
    });
    expect(preview.totals).toMatchObject({ grandTotal: '1062.00', igstTotal: '0.00' });
    expect(preview.skipped).toBe(0);
  });

  it('leaves incomplete lines out of the totals and keeps line positions', () => {
    const preview = previewDocument([{ qty: '', rate: '5' }, line], 'INTER');
    expect(preview.lines[0]).toBeNull();
    expect(preview.lines[1]).toMatchObject({ igstAmount: '162.00' });
    expect(preview.totals.grandTotal).toBe('1062.00');
    expect(preview.skipped).toBe(1);
  });

  it('puts the whole tax in one figure when the tax mode is unknown', () => {
    const preview = previewDocument([line], null);
    expect(preview.totals).toMatchObject({ cgstTotal: '0.00', igstTotal: '162.00' });
  });
});

function validationFailed(fields: { path: string; message: string }[]) {
  return new ApiError(400, 'validation_failed', 'Some fields are not valid.', { fields });
}

describe('documentFormErrors', () => {
  const options = {
    header: ['supplierId', 'documentDate'],
    lineFields: LINE_FIELDS.priced,
    lineCount: 3,
  };

  it('finds the target cell of a line error', () => {
    expect(lineErrorTarget('lines[2].qty', LINE_FIELDS.qty, 3)).toBe('lines[2].qty');
    expect(lineErrorTarget('lines[2].purchaseOrderLineId', LINE_FIELDS.qty, 3)).toBe(
      'lines[2].itemId',
    );
    expect(lineErrorTarget('lines[1]', LINE_FIELDS.qty, 3)).toBe('lines[1].itemId');
    expect(lineErrorTarget('lines[3].qty', LINE_FIELDS.qty, 3)).toBeNull();
    expect(lineErrorTarget('supplierId', LINE_FIELDS.qty, 3)).toBeNull();
  });

  it('puts header, line-cell and list messages under their fields', () => {
    const result = documentFormErrors(
      validationFailed([
        { path: 'supplierId', message: 'Choose a supplier.' },
        { path: 'lines.2.qty', message: 'Enter a quantity above 0.' },
        { path: 'lines.0.gstRate', message: 'Choose a GST rate.' },
        { path: 'lines', message: 'Add at least one line.' },
      ]),
      options,
    );
    expect(result.fields).toEqual({
      supplierId: 'Choose a supplier.',
      'lines[2].qty': 'Enter a quantity above 0.',
      'lines[0].gstRate': 'Choose a GST rate.',
      lines: 'Add at least one line.',
    });
    expect(result.form).toBeNull();
  });

  it('moves a hidden line field error to the line item cell (first message wins)', () => {
    const result = documentFormErrors(
      validationFailed([
        { path: 'lines.1.itemId', message: 'Choose an item.' },
        { path: 'lines.1.purchaseOrderLineId', message: 'This PO line is fully received.' },
        { path: 'lines.2.purchaseOrderLineId', message: 'Only 4 still to receive.' },
      ]),
      options,
    );
    expect(result.fields).toEqual({
      'lines[1].itemId': 'Choose an item.',
      'lines[2].itemId': 'Only 4 still to receive.',
    });
  });

  it('sends errors of lines that are not on screen to the Alert', () => {
    const result = documentFormErrors(
      validationFailed([{ path: 'lines.7.qty', message: 'Enter a quantity above 0.' }]),
      options,
    );
    expect(result.fields).toEqual({});
    expect(result.form).toBe('Some fields are not valid.');
  });

  it('shows a business refusal in the Alert', () => {
    const error = new ApiError(409, 'not_allowed', 'Only a draft can be changed.');
    expect(documentFormErrors(error, options)).toEqual({
      fields: {},
      form: 'Only a draft can be changed.',
    });
  });
});

describe('stockShortages', () => {
  const shortage = {
    itemId: ID,
    itemCode: 'ITEM-0001',
    itemName: 'Steel rod',
    uom: 'KG',
    warehouseId: ID,
    warehouseCode: 'MAIN',
    warehouseName: 'Main store',
    available: '4.000',
    requested: '10.000',
    paths: ['lines.0.qty'],
  };

  it('reads the shortage lines of insufficient_stock', () => {
    const error = new ApiError(422, 'insufficient_stock', 'Only 4 KG of Steel rod in Main store.', {
      shortages: [shortage],
    });
    expect(stockShortages(error)).toEqual([
      {
        itemId: ID,
        itemCode: 'ITEM-0001',
        itemName: 'Steel rod',
        uom: 'KG',
        warehouseId: ID,
        warehouseName: 'Main store',
        available: '4.000',
        requested: '10.000',
      },
    ]);
  });

  it('gives no lines for other errors or malformed details', () => {
    expect(stockShortages(new ApiError(409, 'not_allowed', 'No.'))).toEqual([]);
    expect(stockShortages(new ApiError(422, 'insufficient_stock', 'No.', {}))).toEqual([]);
    expect(stockShortages(new Error('boom'))).toEqual([]);
  });
});

describe('document list query', () => {
  const spec = { supplierId: isUuid, dateFrom: isIsoDate, dateTo: isIsoDate };

  it('takes sortable columns and statuses from the shared list schema', () => {
    expect(documentListConfig(purchaseOrderListQuerySchema)).toEqual({
      sortable: ['number', 'documentDate', 'grandTotal'],
      filters: { status: ['DRAFT', 'SENT', 'PARTLY_RECEIVED', 'RECEIVED', 'CANCELLED'] },
    });
  });

  it('reads only well-formed URL filters', () => {
    const params = new URLSearchParams(
      `supplierId=${ID}&dateFrom=2026-12-01&dateTo=2026-13-45&other=x`,
    );
    expect(readUrlFilters(params, spec)).toEqual({ supplierId: ID, dateFrom: '2026-12-01' });
    expect(readUrlFilters(new URLSearchParams('supplierId=nope'), spec)).toEqual({});
  });

  it('writes filters, clears empty ones and goes back to page 1', () => {
    const next = writeUrlFilters(new URLSearchParams('page=3&q=steel&dateFrom=2026-12-01'), {
      dateFrom: null,
      dateTo: '2026-12-31',
    });
    expect(next.toString()).toBe('q=steel&dateTo=2026-12-31');
  });

  it('never sends the master active filter; sends the document status and URL filters', () => {
    const state = defaultListState<'number'>();
    expect(toDocumentListQuery(state)).toEqual({ page: 1, pageSize: 50 });

    const filtered = { ...state, q: 'POR', filters: { status: 'SENT' } };
    expect(
      toDocumentListQuery(filtered, { supplierId: ID, dateFrom: '2026-12-01', dateTo: undefined }),
    ).toEqual({
      q: 'POR',
      status: 'SENT',
      supplierId: ID,
      dateFrom: '2026-12-01',
      page: 1,
      pageSize: 50,
    });
  });

  it('leaves paging out for the Excel export', () => {
    const query = toDocumentListQuery(defaultListState(), {}, { paging: false });
    expect(query).not.toHaveProperty('page');
    expect(query).not.toHaveProperty('pageSize');
  });
});
