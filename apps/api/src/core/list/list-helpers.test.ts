/**
 * Unit tests of the list, code, CSV and audit building blocks (no database).
 */
import { describe, expect, it } from 'vitest';
import { changedFields, withoutSecrets } from '../audit/audit.js';
import { csvCell, toCsv } from '../export/csv.js';
import { formatCode } from '../masters/next-code.js';
import { escapeLike } from './list-page.js';
import { optionsPage } from './options.js';

describe('escapeLike', () => {
  it('makes %, _ and \\ literal', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});

describe('formatCode', () => {
  it('pads to 4 digits and grows past 9999', () => {
    expect(formatCode('CUST', null)).toBe('CUST-0001');
    expect(formatCode('ITEM', 41)).toBe('ITEM-0042');
    expect(formatCode('WH', 9999)).toBe('WH-10000');
  });
});

describe('CSV', () => {
  it('quotes, escapes and neutralises formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('+91 98765')).toBe("'+91 98765");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('Yes');
  });

  it('starts with a BOM and ends lines with CRLF', () => {
    const csv = toCsv([{ header: 'Code', value: (row: { c: string }) => row.c }], [{ c: 'KG' }]);
    expect(csv).toBe('\uFEFFCode\r\nKG\r\n');
  });
});

describe('audit helpers', () => {
  it('records only changed fields', () => {
    expect(changedFields({ a: 1, b: 'x' }, { a: 1, b: 'y' })).toEqual({
      b: { from: 'x', to: 'y' },
    });
    expect(changedFields({ a: 1 }, { a: 1 })).toBeNull();
  });

  it('strips anything that looks like a secret, at any depth', () => {
    expect(
      withoutSecrets({
        name: 'A',
        password: 'p',
        nested: { passwordHash: 'h', token: 't', ok: 1 },
        list: [{ secret: 's', keep: true }],
      }),
    ).toEqual({ name: 'A', nested: { ok: 1 }, list: [{ keep: true }] });
  });
});

describe('optionsPage', () => {
  const option = (n: number) => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    code: `C${String(n)}`,
    name: `N${String(n)}`,
    isActive: true,
  });

  it('caps at the limit with truncated, and adds an included saved value first', async () => {
    const result = await optionsPage(
      { include: option(999).id },
      {
        search: (limit) => Promise.resolve(Array.from({ length: limit }, (_v, i) => option(i))),
        byId: () => Promise.resolve({ ...option(999), isActive: false }),
      },
    );
    expect(result.truncated).toBe(true);
    expect(result.items).toHaveLength(51);
    expect(result.items[0]).toMatchObject({ id: option(999).id, isActive: false });
  });
});
