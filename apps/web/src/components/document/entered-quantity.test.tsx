/** Quantity and rate of a saved line on the View pages, in the main unit and in boxes. */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { pageText } from './document-screen-test-utils';
import { EnteredQuantity, EnteredRate } from './EnteredQuantity';
import { inMainUnit, NAIL, TWO_BOXES } from './line-unit-test-data';

describe('EnteredQuantity', () => {
  const shown = (line: Parameters<typeof EnteredQuantity>[0]['line']) =>
    pageText(renderToString(<EnteredQuantity line={line} />));

  it('shows the quantity as entered and what it is in the main unit', () => {
    expect(shown(TWO_BOXES)).toBe('2 BOX = 24 PCS');
  });

  it("uses each unit's own decimals", () => {
    const line = {
      ...TWO_BOXES,
      item: { ...NAIL, uomCode: 'KG', uomDecimals: 3 },
      qty: '18.000',
      enteredQty: '1.500',
      enteredUom: { ...TWO_BOXES.enteredUom, decimals: 1 },
    };
    expect(shown(line)).toBe('1.5 BOX = 18.000 KG');
  });

  it('shows a line in the main unit once', () => {
    expect(shown(inMainUnit(NAIL, '5.000'))).toBe('5 PCS');
  });
});

describe('EnteredRate', () => {
  const shown = (line: Parameters<typeof EnteredRate>[0]['line']) =>
    pageText(renderToString(<EnteredRate line={line} />));

  it('names the unit the rate is per only when it is not the main unit', () => {
    expect(shown({ ...TWO_BOXES, rate: '1200.00' })).toBe('1,200.00 per BOX');
    expect(shown({ ...inMainUnit(NAIL, '5.000'), rate: '10.00' })).toBe('10.00');
  });
});
