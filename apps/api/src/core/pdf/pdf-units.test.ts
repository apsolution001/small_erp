/**
 * The pure parts of document printing: amount in words (Indian numbering), print formats, HTML
 * escaping, the render-slot limiter and the shared document template (totals, tax split, escaping,
 * watermark, logo). No browser, no database.
 */
import { describe, expect, it } from 'vitest';
import { amountInWords } from './amount-in-words.js';
import { cssBlock, escapeHtml, html, imageDataUri, toHtmlString } from './html.js';
import {
  formatAmount,
  formatDate,
  formatPercent,
  formatQuantity,
  formatState,
  sumAmounts,
} from './print-format.js';
import type { PrintableDocument } from './printable-document.js';
import { RenderSlots, RenderSlotsFullError } from './render-slots.js';
import { renderDocumentHtml } from './templates/tax-document.template.js';

describe('amountInWords', () => {
  it.each([
    ['0', 'Rupees Zero Only'],
    ['0.50', 'Rupees Zero and Fifty Paise Only'],
    ['1', 'Rupees One Only'],
    ['15', 'Rupees Fifteen Only'],
    ['21.05', 'Rupees Twenty-One and Five Paise Only'],
    ['100', 'Rupees One Hundred Only'],
    ['999.99', 'Rupees Nine Hundred Ninety-Nine and Ninety-Nine Paise Only'],
    ['1000', 'Rupees One Thousand Only'],
    ['100000', 'Rupees One Lakh Only'],
    ['125050.75', 'Rupees One Lakh Twenty-Five Thousand Fifty and Seventy-Five Paise Only'],
    [
      '1234567.8',
      'Rupees Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven and Eighty Paise Only',
    ],
    ['10000000', 'Rupees One Crore Only'],
    ['1000000000', 'Rupees One Hundred Crore Only'],
    ['1000000000000', 'Rupees One Lakh Crore Only'],
    [
      '9999999999999.99',
      'Rupees Nine Lakh Ninety-Nine Thousand Nine Hundred Ninety-Nine Crore Ninety-Nine Lakh Ninety-Nine Thousand Nine Hundred Ninety-Nine and Ninety-Nine Paise Only',
    ],
  ])('%s → %s', (amount, words) => {
    expect(amountInWords(amount)).toBe(words);
  });

  it('refuses anything that is not a non-negative amount with up to 2 decimals', () => {
    for (const bad of ['', '-1', '1.234', 'abc', '1e5', '1,000']) {
      expect(() => amountInWords(bad)).toThrow();
    }
  });
});

describe('print formats', () => {
  it('formats amounts with Indian grouping and 2 decimals, exactly', () => {
    expect(formatAmount('0')).toBe('0.00');
    expect(formatAmount('999.5')).toBe('999.50');
    expect(formatAmount('1000')).toBe('1,000.00');
    expect(formatAmount('100090.00')).toBe('1,00,090.00');
    expect(formatAmount('1234567890123.45')).toBe('12,34,56,78,90,123.45');
    expect(() => formatAmount('1.234')).toThrow();
  });

  it('sums amounts exactly', () => {
    expect(sumAmounts(['9000.00', '9000.00', '0.00'])).toBe('18000.00');
    expect(sumAmounts(['0.1', '0.2'])).toBe('0.30');
    expect(sumAmounts([])).toBe('0.00');
  });

  it('formats quantities by the unit decimals without hiding digits', () => {
    expect(formatQuantity('12.000', 0)).toBe('12');
    expect(formatQuantity('2.5', 3)).toBe('2.500');
    expect(formatQuantity('2.125', 0)).toBe('2.125');
    expect(formatQuantity('1500.000', 0)).toBe('1,500');
  });

  it('formats percents, dates and states', () => {
    expect(formatPercent('18.00')).toBe('18');
    expect(formatPercent('2.50')).toBe('2.5');
    expect(formatPercent(12)).toBe('12');
    expect(formatDate('2026-12-05')).toBe('05 Dec 2026');
    expect(formatDate(null)).toBeNull();
    expect(() => formatDate('2026-13-01')).toThrow();
    expect(formatState('27')).toBe('Maharashtra (27)');
    expect(formatState('99')).toBe('99');
    expect(formatState(null)).toBeNull();
  });
});

describe('html', () => {
  it('escapes every interpolated value and keeps nested fragments', () => {
    const name = `<img src=x onerror="alert(1)">'&\``;
    const items = ['a', 'b'].map((x) => html`<li>${x}</li>`);
    const out = toHtmlString(
      html`<p>${name}</p>
        <ul>
          ${items}
        </ul>`,
    );
    // html`` keeps the template's own whitespace, and Prettier reflows html`` templates, so the
    // whitespace between tags is not part of the check.
    expect(out.replaceAll(/>\s+</g, '><')).toBe(
      '<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;&#96;</p><ul><li>a</li><li>b</li></ul>',
    );
    expect(escapeHtml('a < b')).toBe('a &lt; b');
    expect(toHtmlString(html`${null}${undefined}${false}${0}`)).toBe('0');
  });

  it('refuses a stylesheet that could close its element and an unknown image type', () => {
    expect(() => cssBlock('a{}</style><script>')).toThrow();
    expect(() =>
      imageDataUri(Buffer.from('x'), 'image/svg+xml', { alt: '', className: '' }),
    ).toThrow();
  });
});

describe('RenderSlots', () => {
  it('runs at most maxActive tasks at once, queues up to maxWaiting, refuses the rest', async () => {
    const slots = new RenderSlots(2, 1);
    const gates: (() => void)[] = [];
    let running = 0;
    let peak = 0;
    const task = () =>
      slots.run(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise<void>((resolve) => gates.push(resolve));
        running -= 1;
        return 'done';
      });

    const first = task();
    const second = task();
    const third = task(); // waits
    await expect(task()).rejects.toBeInstanceOf(RenderSlotsFullError);
    expect(slots.load).toEqual({ active: 2, waiting: 1 });

    while (gates.length > 0 || slots.load.active > 0) {
      gates.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await expect(Promise.all([first, second, third])).resolves.toEqual(['done', 'done', 'done']);
    expect(peak).toBe(2);
    expect(slots.load).toEqual({ active: 0, waiting: 0 });
  });

  it('releases the slot when a task fails', async () => {
    const slots = new RenderSlots(1, 0);
    await expect(slots.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(slots.run(() => Promise.resolve(1))).resolves.toBe(1);
  });
});

function sampleDocument(overrides: Partial<PrintableDocument> = {}): PrintableDocument {
  return {
    title: 'Purchase Order',
    number: 'POR-1226-0001',
    watermark: null,
    company: {
      name: 'Acme <Tools>',
      gstin: '27AAAAA0000A1Z5',
      pan: 'AAAAA0000A',
      address: 'Plot 1, MIDC',
      city: 'Pune',
      stateCode: '27',
      pincode: '411001',
      phone: '9800000000',
      email: 'a@acme.test',
      logo: { bytes: Buffer.from([0x89, 0x50]), contentType: 'image/png' },
    },
    parties: [
      {
        heading: 'Supplier',
        name: 'Steel & Co',
        code: 'SUP-1',
        gstin: '24BBBBB0000B1Z5',
        address: null,
        city: 'Surat',
        stateCode: '24',
        pincode: null,
        phone: null,
        email: null,
      },
    ],
    details: [
      { label: 'PO number', value: 'POR-1226-0001' },
      { label: 'Expected by', value: null },
    ],
    body: {
      kind: 'priced',
      taxMode: 'INTER',
      lines: [
        {
          lineNo: 1,
          itemCode: 'BOLT',
          itemName: 'Hex Bolt',
          hsnCode: '7318',
          qty: '1500.000',
          uomCode: 'NOS',
          uomDecimals: 0,
          rate: '2.00',
          discountPct: '0.00',
          gstRate: '18.00',
          taxableAmount: '3000.00',
          cgstAmount: '0.00',
          sgstAmount: '0.00',
          igstAmount: '540.00',
          lineTotal: '3540.00',
        },
      ],
      totals: {
        taxableTotal: '3000.00',
        cgstTotal: '0.00',
        sgstTotal: '0.00',
        igstTotal: '540.00',
        grandTotal: '3540.00',
      },
    },
    notes: null,
    signatureLabel: 'Authorised signatory',
    ...overrides,
  };
}

/** The page with the whitespace between tags removed, so assertions ignore source formatting. */
function rendered(doc: PrintableDocument): string {
  return renderDocumentHtml(doc).replace(/>\s+</g, '><');
}

describe('renderDocumentHtml', () => {
  it('prints company, logo, party, lines, IGST total and the amount in words', () => {
    const page = rendered(sampleDocument());
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain('Acme &lt;Tools&gt;');
    expect(page).not.toContain('Acme <Tools>');
    expect(page).toContain('src="data:image/png;base64,iVA="');
    expect(page).toContain('Steel &amp; Co (SUP-1)');
    expect(page).toContain('Gujarat (24)');
    expect(page).toContain('Maharashtra (27)');
    expect(page).toContain('<td>7318</td>');
    expect(page).toContain('1,500');
    expect(page).toContain('540.00');
    expect(page).toContain('<td>IGST</td><td>540.00</td>');
    expect(page).not.toContain('<td>CGST</td>');
    expect(page).toContain('Rupees Three Thousand Five Hundred Forty Only');
    // An empty detail row is left out.
    expect(page).not.toContain('Expected by');
    expect(page).not.toContain('class="watermark"');
  });

  it('prints CGST + SGST for INTRA, the watermark and escaped notes', () => {
    const base = sampleDocument();
    if (base.body.kind !== 'priced') throw new Error('sample is priced');
    const page = rendered({
      ...base,
      watermark: 'DRAFT',
      notes: '</div><script>x</script>',
      company: { ...base.company, logo: null },
      body: {
        ...base.body,
        taxMode: 'INTRA',
        totals: {
          ...base.body.totals,
          cgstTotal: '270.00',
          sgstTotal: '270.00',
          igstTotal: '0.00',
        },
      },
    });
    expect(page).toContain('<td>CGST</td><td>270.00</td>');
    expect(page).toContain('<td>SGST</td><td>270.00</td>');
    expect(page).not.toContain('<td>IGST</td>');
    expect(page).toContain('<div class="watermark">DRAFT</div>');
    expect(page).toContain('&lt;/div&gt;&lt;script&gt;x&lt;/script&gt;');
    expect(page).not.toContain('<script>');
    expect(page).not.toContain('<img');
  });

  it('prints a quantity-only body (delivery challan) without prices or totals', () => {
    const page = rendered(
      sampleDocument({
        title: 'Delivery Challan',
        body: {
          kind: 'quantity',
          lines: [
            {
              lineNo: 1,
              itemCode: 'BOLT',
              itemName: 'Hex Bolt',
              hsnCode: null,
              qty: '10',
              uomCode: 'NOS',
              uomDecimals: 0,
            },
          ],
        },
      }),
    );
    expect(page).toContain('Delivery Challan');
    expect(page).toContain('Hex Bolt');
    expect(page).not.toContain('Rate');
    expect(page).not.toContain('Amount in words');
  });
});
