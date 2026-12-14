/**
 * The Excel building blocks without a server or database: the upload safety gate (magic bytes,
 * workbook parts, ZIP bomb), cell values → text, the template and the sheet reader.
 */
import ExcelJS from 'exceljs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { cellText } from './cell-text.js';
import type { SheetColumn } from './sheet-columns.js';
import { readSheet, SheetFileError } from './sheet-reader.js';
import { buildTemplate, columnLetter } from './template.js';
import { assertSafeXlsx, XLSX_MAX_UNCOMPRESSED_BYTES, XlsxRejectedError } from './xlsx-guard.js';

interface ZipEntry {
  name: string;
  data: Buffer;
  /** Store instead of deflate. */
  stored?: boolean;
  /** Lie about the inflated size in the headers. */
  declaredSize?: number;
  /** A different name in the local header (JSZip reads that one). */
  localName?: string;
  /** Raw extra field bytes in the central header. */
  centralExtra?: Buffer;
}

/** A minimal ZIP archive (no CRC check is made by the guard, so CRC is left 0). */
function zip(entries: readonly ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const localName = Buffer.from(entry.localName ?? entry.name);
    const extra = entry.centralExtra ?? Buffer.alloc(0);
    const body = entry.stored === true ? entry.data : deflateRawSync(entry.data);
    const size = entry.declaredSize ?? entry.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.stored === true ? 0 : 8, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(localName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.stored === true ? 0 : 8, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(offset, 42);
    locals.push(local, localName, body);
    centrals.push(central, name, extra);
    offset += local.length + localName.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const WORKBOOK_PARTS: ZipEntry[] = [
  { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
  { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') },
];

function reason(bytes: Buffer): string | null {
  try {
    assertSafeXlsx(bytes);
    return null;
  } catch (error) {
    if (error instanceof XlsxRejectedError) return error.reason;
    throw error;
  }
}

type Key = 'code' | 'name' | 'kind';
const COLUMNS: readonly SheetColumn<Key>[] = [
  { key: 'code', header: 'Code', required: true, format: 'text', hint: 'Code.', example: 'A1' },
  { key: 'name', header: 'Name', required: true, format: 'text', hint: 'Name.', example: 'A' },
  {
    key: 'kind',
    header: 'Kind',
    required: false,
    format: 'text',
    list: ['RM', 'FG', 'SCRAP'],
    hint: 'Kind.',
    example: 'RM',
  },
];

async function workbook(sheet: string, rows: unknown[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(sheet);
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

const read = (bytes: Buffer, maxRows = 100) =>
  readSheet(bytes, { sheetName: 'Things', columns: COLUMNS, maxRows });

describe('xlsx safety gate', () => {
  it('accepts a real workbook', async () => {
    expect(reason(await workbook('Things', [['Code']]))).toBeNull();
  });

  it('refuses a file that is not a ZIP, naming old .xls / protected files separately', () => {
    expect(reason(Buffer.from('Code,Name\nA,B\n'))).toBe('not_xlsx');
    expect(reason(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]))).toBe(
      'legacy_or_encrypted',
    );
  });

  it('refuses a ZIP that is not a workbook (e.g. a .docx renamed)', () => {
    expect(reason(zip([{ name: 'word/document.xml', data: Buffer.from('<w/>') }]))).toBe(
      'not_xlsx',
    );
  });

  it('refuses a ZIP bomb: the real inflated size is capped, whatever the header says', () => {
    const bomb = Buffer.alloc(XLSX_MAX_UNCOMPRESSED_BYTES + 1024, 0x41);
    expect(reason(zip([...WORKBOOK_PARTS, { name: 'xl/big.xml', data: bomb }]))).toBe('too_large');
    expect(
      reason(zip([...WORKBOOK_PARTS, { name: 'xl/big.xml', data: bomb, declaredSize: 10 }])),
    ).toBe('too_large');
  });

  it('refuses an entry whose size does not match its header, and a truncated archive', () => {
    const lying = zip([
      ...WORKBOOK_PARTS,
      { name: 'xl/a.xml', data: Buffer.from('x'.repeat(500)), declaredSize: 400 },
    ]);
    expect(reason(lying)).toBe('corrupt');
    const good = zip(WORKBOOK_PARTS);
    expect(reason(good.subarray(0, good.length - 30))).toBe('corrupt');
  });

  describe('worksheet names exceljs would parse but a strict scan would skip', () => {
    const huge = Buffer.from(
      '<worksheet><dataValidations><dataValidation sqref="A1:XFD1048576"/></dataValidations></worksheet>',
    );
    const withSheet = (entry: Omit<ZipEntry, 'data'>) =>
      reason(zip([...WORKBOOK_PARTS, { ...entry, data: huge }]));

    it('scans the canonical worksheet name and any other xl/worksheets part', () => {
      expect(withSheet({ name: 'xl/worksheets/sheet1.xml' })).toBe('too_large');
      expect(withSheet({ name: 'xl/worksheets/other.xml' })).toBe('too_large');
    });

    it.each([
      '/xl/worksheets/sheet1.xml',
      '\\xl/worksheets/sheet1.xml',
      'foo/xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet1.xml.x',
      'xl/worksheets/sheet1.xmlx',
      'xl/./worksheets/sheet1.xml',
      'xl//worksheets/sheet1.xml',
      'xl/../xl/worksheets/sheet1.xml',
      'xl\\worksheets\\sheet1.xml',
      'xl/worksheets/sheet1\u00e9.xml',
    ])('refuses %j', (name) => {
      expect(withSheet({ name })).toBe('corrupt');
    });

    it('refuses a local header name that differs from the central one', () => {
      expect(withSheet({ name: 'docProps/x.bin', localName: 'xl/worksheets/sheet1.xml' })).toBe(
        'corrupt',
      );
    });

    it('refuses a unicode-path extra field that would rename the entry', () => {
      const path = Buffer.from('xl/worksheets/sheet1.xml');
      const extra = Buffer.alloc(4 + 5 + path.length);
      extra.writeUInt16LE(0x7075, 0);
      extra.writeUInt16LE(5 + path.length, 2);
      extra.writeUInt8(1, 4);
      path.copy(extra, 9);
      expect(withSheet({ name: 'docProps/x.bin', centralExtra: extra })).toBe('corrupt');
    });
  });
});

describe('cell text', () => {
  it('reads every kind of cell value as the text a user would type', () => {
    expect(cellText(null)).toBe('');
    expect(cellText(' KG ')).toBe(' KG ');
    expect(cellText(12.5)).toBe('12.5');
    expect(cellText(9876543210)).toBe('9876543210');
    expect(cellText(true)).toBe('TRUE');
    expect(cellText(new Date(Date.UTC(2026, 3, 1)))).toBe('2026-04-01');
    expect(cellText({ richText: [{ text: 'Steel ' }, { text: 'rod' }] })).toBe('Steel rod');
    expect(cellText({ text: 'mail', hyperlink: 'mailto:a@b.in' })).toBe('mail');
    expect(cellText({ formula: 'A1*2', result: 24 })).toBe('24');
    expect(cellText({ error: '#N/A' })).toBe('#N/A');
  });
});

describe('template', () => {
  it('marks required headers, adds instructions and a dropdown for fixed lists', async () => {
    const bytes = await buildTemplate({
      sheetName: 'Things',
      title: 'Import things',
      columns: COLUMNS,
      rules: ['A special rule.'],
      maxRows: 5000,
    });
    expect(reason(bytes)).toBeNull();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes as unknown as ExcelJS.Buffer);
    expect(book.worksheets.map((ws) => ws.name)).toEqual(['Things', 'Instructions', 'Lists']);

    const data = book.getWorksheet('Things');
    expect(data?.getRow(1).values).toEqual([undefined, 'Code *', 'Name *', 'Kind']);
    expect(data?.rowCount).toBe(1);
    const validation = data?.getCell('C2').dataValidation;
    expect(validation).toMatchObject({ type: 'list', formulae: ['Lists!$A$2:$A$4'] });
    expect(data?.getCell('C5001').dataValidation).toMatchObject({ type: 'list' });

    const lists = book.getWorksheet('Lists');
    expect(lists?.state).toBe('hidden');
    expect([2, 3, 4].map((row) => lists?.getCell(`A${String(row)}`).value)).toEqual([
      'RM',
      'FG',
      'SCRAP',
    ]);

    const instructions = book.getWorksheet('Instructions');
    const texts: string[] = [];
    instructions?.eachRow((row) => {
      texts.push(JSON.stringify(row.values));
    });
    expect(texts.join('\n')).toContain('A special rule.');
    expect(texts.join('\n')).toContain('"Code","Yes","Code.","A1"');
  });

  it('names columns past Z', () => {
    expect([1, 26, 27, 52, 53].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA']);
  });

  it('can be read back by the reader (no data rows)', async () => {
    const bytes = await buildTemplate({
      sheetName: 'Things',
      title: 'Import things',
      columns: COLUMNS,
      rules: [],
      maxRows: 5000,
    });
    expect(await read(bytes)).toEqual([]);
  });
});

describe('sheet reader', () => {
  it('maps headers in any order and case, skips blank rows, keeps Excel row numbers', async () => {
    const bytes = await workbook('Things', [
      ['name', 'CODE *', 'Kind'],
      ['Alpha', 'a1', 'RM'],
      [],
      ['', '', ''],
      ['Beta', 'B2', null],
    ]);
    expect(await read(bytes)).toEqual([
      { rowNumber: 2, values: { code: 'a1', name: 'Alpha', kind: 'RM' } },
      { rowNumber: 5, values: { code: 'B2', name: 'Beta', kind: '' } },
    ]);
  });

  it('uses the first data sheet when the named one is missing', async () => {
    const bytes = await workbook('Sheet1', [
      ['Code', 'Name'],
      ['X', 'Y'],
    ]);
    expect(await read(bytes)).toEqual([
      { rowNumber: 2, values: { code: 'X', name: 'Y', kind: '' } },
    ]);
  });

  it('refuses missing required, unknown and repeated columns as a file problem', async () => {
    await expect(read(await workbook('Things', [['Code', 'Colour', 'Code']]))).rejects.toThrow(
      'Missing required column(s): Name. Unknown column(s): Colour. Column(s) used twice: Code.',
    );
    await expect(read(await workbook('Things', [[], ['a', 'b']]))).rejects.toBeInstanceOf(
      SheetFileError,
    );
  });

  it('refuses more rows than the limit', async () => {
    const rows = [['Code', 'Name'], ...Array.from({ length: 4 }, (_, i) => [`C${String(i)}`, 'n'])];
    await expect(read(await workbook('Things', rows), 3)).rejects.toThrow(
      'This file has more than 3 rows. Split it into smaller files.',
    );
    expect(await read(await workbook('Things', rows), 4)).toHaveLength(4);
  });

  it('turns an unsafe or broken upload into a clear file problem', async () => {
    await expect(read(Buffer.from('not a workbook'))).rejects.toThrow(
      'This is not an Excel workbook.',
    );
  });
});
