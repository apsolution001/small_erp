/** The words of the low-stock alert and the 5-day rule (pure, no database). */
import { describe, expect, it } from 'vitest';
import { isAlertDue } from './low-stock-alert.js';
import { lowStockEmailMessage, MAX_LISTED_ITEMS } from './low-stock-email-message.js';
import type { LowStockRow } from './low-stock.repo.js';

const ITEM: LowStockRow = {
  itemId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  itemCode: 'RM-1',
  itemName: 'Steel Coil',
  uomCode: 'KG',
  uomDecimals: 3,
  totalQty: '12.500',
  reorderLevel: '20.000',
  shortage: '7.500',
  supplierId: null,
  supplierCode: null,
  supplierName: null,
  minOrderQty: '0.000',
  leadTimeDays: 0,
};

const message = (items: readonly LowStockRow[]) =>
  lowStockEmailMessage({
    toEmail: 'admin@ravi.com',
    companyName: 'Ravi Steel',
    items,
    appUrl: 'https://app.example.com',
  });

describe('low-stock alert message', () => {
  it('lists each item with stock, level and shortage, and links to the report', () => {
    const { to, subject, html, text } = message([ITEM]);
    expect(to).toEqual([{ address: 'admin@ravi.com' }]);
    expect(subject).toBe('Low stock: 1 item is below the reorder level');
    for (const body of [html, text ?? '']) {
      for (const part of ['Ravi Steel', 'RM-1 — Steel Coil', '12.5', '20', '7.5', 'KG']) {
        expect(body).toContain(part);
      }
      expect(body).toContain('https://app.example.com/inventory/low-stock');
      expect(body).toContain('turned off in Company settings');
    }
  });

  it('lists at most the limit and says how many more there are', () => {
    const many = Array.from({ length: MAX_LISTED_ITEMS + 3 }, (_, n) => ({
      ...ITEM,
      itemCode: `RM-${String(n)}`,
    }));
    const { subject, text } = message(many);
    expect(subject).toContain(`${String(MAX_LISTED_ITEMS + 3)} items are`);
    expect(text).toContain('And 3 more.');
  });

  it('escapes item names in the HTML', () => {
    const { html } = message([{ ...ITEM, itemName: '<b>Coil</b> & Co' }]);
    expect(html).not.toContain('<b>Coil');
    expect(html).toContain('&lt;b&gt;Coil&lt;/b&gt; &amp; Co');
  });
});

describe('when an item is alerted again', () => {
  it.each([
    [undefined, true],
    ['2026-12-30', false],
    ['2026-12-26', false],
    ['2026-12-25', true],
    ['2026-11-01', true],
  ])('last alert %s → due %s on 30 December', (alertedOn, due) => {
    expect(isAlertDue(alertedOn, '2026-12-30')).toBe(due);
  });
});
