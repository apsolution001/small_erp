import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { previewDocument } from './document-math';
import { DocumentTotals } from './DocumentTotals';

const LINES = [
  { qty: '10', rate: '100', discountPct: '10', gstRate: '18' },
  { qty: '5', rate: '100', discountPct: '0', gstRate: '18' },
  { qty: '', rate: '100', discountPct: '50', gstRate: '18' },
];

describe('DocumentTotals', () => {
  it('shows the subtotal and the discount above the grand total', () => {
    const preview = previewDocument(LINES, 'INTER');
    // The incomplete third line is not counted.
    expect(preview.discount).toEqual({ subtotal: '1500.00', discountTotal: '100.00' });
    const html = renderToString(
      <DocumentTotals totals={preview.totals} taxMode="INTER" discount={preview.discount} />,
    );
    expect(html).toContain('1,500.00');
    expect(html).toContain('-100.00');
    const order = ['Subtotal', 'Discount', 'Taxable value', 'IGST', 'Grand total'];
    const places = order.map((label) => html.indexOf(label));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('shows no minus sign without a discount', () => {
    const preview = previewDocument([{ ...LINES[1], qty: '5' }], 'INTER');
    const html = renderToString(
      <DocumentTotals totals={preview.totals} taxMode="INTER" discount={preview.discount} />,
    );
    expect(html).toContain('Discount');
    expect(html).not.toContain('-0.00');
  });

  it('leaves both rows out on documents that do not pass a discount', () => {
    const preview = previewDocument(LINES, 'INTER');
    const html = renderToString(<DocumentTotals totals={preview.totals} taxMode="INTER" />);
    expect(html).not.toContain('Subtotal');
    expect(html).not.toContain('Discount');
  });
});
