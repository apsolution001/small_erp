/**
 * The safety gate in front of the Excel parser. An `.xlsx` file is a ZIP archive, so before
 * exceljs sees an upload this checks, from the bytes alone (never the file name or the browser's
 * Content-Type, both controlled by the client):
 *
 * - magic bytes: a ZIP local file header (`PK\x03\x04`). An old `.xls` or a password-protected
 *   workbook (both OLE compound files, `D0 CF 11 E0`) gets its own clear message;
 * - it is a workbook: the archive holds `[Content_Types].xml` and `xl/workbook.xml`;
 * - no encrypted entries, no ZIP64, a bounded number of entries;
 * - plain part names (same in the local and central headers, no `/`-prefix, `..`, `\`, unicode
 *   path override), so exceljs never parses a worksheet under a name the scan below skipped;
 * - ZIP-bomb guard: every entry is really inflated with a hard output cap
 *   (`zlib.inflateRawSync({ maxOutputLength })`), so a header that lies about its size cannot make
 *   the parser expand a 5 MB upload into gigabytes. The total inflated size is capped too;
 * - parser-bomb guard: the worksheets' cell count and the area of their data-validation and
 *   merged ranges (which exceljs expands cell by cell) are capped, so a small file cannot make the
 *   API build millions of objects.
 *
 * Pure (bytes in, verdict out), so it is unit-tested without a server.
 */
import { inflateRawSync } from 'node:zlib';
import { scanWorksheet } from './worksheet-scan.js';

/**
 * Most inflated bytes a workbook may hold (all entries together). A full 5,000-row template with
 * 20 columns is about 10 MB of XML.
 */
export const XLSX_MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;

/** Most cells in all worksheets together (5,000 rows × 60 columns). */
export const XLSX_MAX_CELLS = 300_000;

/**
 * Most cells under data-validation and merged ranges, which exceljs expands cell by cell (the
 * template's dropdowns cover at most 5,000 rows × a few columns).
 */
export const XLSX_MAX_RANGE_CELLS = 100_000;

const WORKSHEET_PART = /^xl\/worksheets\/[^/]+\.xml$/;
/** How exceljs 4.4.0 spots a worksheet (unanchored), and the only form we let it see. */
const EXCELJS_WORKSHEET = /xl\/worksheets\/sheet(\d+)[.]xml/;
const STRICT_WORKSHEET = /^xl\/worksheets\/sheet\d+\.xml$/;
/** Printable ASCII only: real OOXML part names never need more. */
const SAFE_NAME_CHARS = /^[\x20-\x7e]+$/;
/** ZIP "Info-ZIP Unicode Path" extra field: JSZip would use it instead of the stored name. */
const UNICODE_PATH_EXTRA = 0x7075;

/** Most entries (files) inside the archive. A real workbook has a few dozen. */
export const XLSX_MAX_ENTRIES = 2000;

export type XlsxRejection = 'not_xlsx' | 'legacy_or_encrypted' | 'too_large' | 'corrupt';

export class XlsxRejectedError extends Error {
  override readonly name = 'XlsxRejectedError';
  constructor(readonly reason: XlsxRejection) {
    super(`xlsx rejected: ${reason}`);
  }
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
const ZIP64_MARKER = 0xffffffff;
const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;
const FLAG_ENCRYPTED = 0x1;

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const REQUIRED_PARTS = ['[Content_Types].xml', 'xl/workbook.xml'] as const;

interface CentralEntry {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  hasUnicodePath: boolean;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length && signature.every((byte, i) => bytes[i] === byte);
}

function reject(reason: XlsxRejection): never {
  throw new XlsxRejectedError(reason);
}

function hasExtraField(buffer: Buffer, start: number, end: number, id: number): boolean {
  for (let offset = start; offset + 4 <= end; offset += 4 + buffer.readUInt16LE(offset + 2)) {
    if (buffer.readUInt16LE(offset) === id) return true;
  }
  return false;
}

/**
 * Rejects a part name exceljs/JSZip would read differently from how the scan below sees it:
 * JSZip resolves `.`/`..`/empty segments (and uses the local header's name), exceljs strips a
 * leading `/` and spots worksheets with an unanchored pattern. So only plain, canonical names
 * pass, and any name exceljs would treat as a worksheet must be exactly `xl/worksheets/sheetN.xml`.
 */
function assertSafeName(name: string): void {
  if (!SAFE_NAME_CHARS.test(name)) reject('corrupt');
  if (name.startsWith('/') || name.includes('\\') || name.includes('..')) reject('corrupt');
  const segments = name.split('/');
  const last = segments.length - 1;
  if (segments.some((segment, i) => segment === '.' || (segment === '' && i !== last))) {
    reject('corrupt');
  }
  if (EXCELJS_WORKSHEET.test(name) && !STRICT_WORKSHEET.test(name)) reject('corrupt');
}

/** Offset of the End Of Central Directory record (searched from the end, past any comment). */
function findEndOfCentralDirectory(buffer: Buffer): number {
  const lowest = Math.max(0, buffer.length - EOCD_SIZE - MAX_COMMENT);
  for (let offset = buffer.length - EOCD_SIZE; offset >= lowest; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) return offset;
  }
  return reject('corrupt');
}

function readCentralDirectory(buffer: Buffer): CentralEntry[] {
  const eocd = findEndOfCentralDirectory(buffer);
  const count = buffer.readUInt16LE(eocd + 10);
  const size = buffer.readUInt32LE(eocd + 12);
  const start = buffer.readUInt32LE(eocd + 16);
  if (count === 0xffff || size === ZIP64_MARKER || start === ZIP64_MARKER) reject('corrupt');
  if (count > XLSX_MAX_ENTRIES) reject('too_large');
  if (start + size > eocd) reject('corrupt');

  const entries: CentralEntry[] = [];
  let offset = start;
  for (let index = 0; index < count; index += 1) {
    if (offset + CENTRAL_HEADER_SIZE > eocd) reject('corrupt');
    if (buffer.readUInt32LE(offset) !== CENTRAL_HEADER) reject('corrupt');
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const nameEnd = offset + CENTRAL_HEADER_SIZE + nameLength;
    if (nameEnd + extraLength > eocd) reject('corrupt');
    entries.push({
      hasUnicodePath: hasExtraField(buffer, nameEnd, nameEnd + extraLength, UNICODE_PATH_EXTRA),
      flags: buffer.readUInt16LE(offset + 8),
      method: buffer.readUInt16LE(offset + 10),
      compressedSize: buffer.readUInt32LE(offset + 20),
      uncompressedSize: buffer.readUInt32LE(offset + 24),
      localHeaderOffset: buffer.readUInt32LE(offset + 42),
      name: buffer.toString('utf8', offset + CENTRAL_HEADER_SIZE, nameEnd),
    });
    offset = nameEnd + extraLength + commentLength;
  }
  return entries;
}

/** The entry's inflated bytes, inflating at most `budget` bytes. */
function inflate(buffer: Buffer, entry: CentralEntry, budget: number): Buffer {
  if ((entry.flags & FLAG_ENCRYPTED) !== 0) reject('legacy_or_encrypted');
  if (entry.compressedSize === ZIP64_MARKER || entry.uncompressedSize === ZIP64_MARKER) {
    reject('corrupt');
  }
  if (entry.uncompressedSize > budget) reject('too_large');

  const local = entry.localHeaderOffset;
  if (local + LOCAL_HEADER_SIZE > buffer.length) reject('corrupt');
  if (buffer.readUInt32LE(local) !== LOCAL_HEADER) reject('corrupt');
  const localNameLength = buffer.readUInt16LE(local + 26);
  const nameStart = local + LOCAL_HEADER_SIZE;
  if (nameStart + localNameLength > buffer.length) reject('corrupt');
  // JSZip (inside exceljs) takes the name from the local header, so it must match the one checked.
  if (buffer.toString('utf8', nameStart, nameStart + localNameLength) !== entry.name) {
    reject('corrupt');
  }
  const dataStart = nameStart + localNameLength + buffer.readUInt16LE(local + 28);
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buffer.length) reject('corrupt');
  const data = buffer.subarray(dataStart, dataEnd);

  if (entry.method === METHOD_STORED) return data;
  if (entry.method !== METHOD_DEFLATED) reject('corrupt');
  try {
    // One byte over the budget is enough to know it is too large.
    return inflateRawSync(data, { maxOutputLength: budget + 1 });
  } catch (error) {
    if (error instanceof RangeError) reject('too_large');
    return reject('corrupt');
  }
}

/**
 * Throws `XlsxRejectedError` unless `bytes` is a plain (unencrypted) `.xlsx` workbook whose
 * contents inflate to at most `XLSX_MAX_UNCOMPRESSED_BYTES`, with at most `XLSX_MAX_CELLS` cells
 * and `XLSX_MAX_RANGE_CELLS` cells under data-validation and merged ranges (`worksheet-scan.ts`).
 */
export function assertSafeXlsx(bytes: Buffer): void {
  if (startsWith(bytes, OLE_SIGNATURE)) reject('legacy_or_encrypted');
  if (bytes.length < LOCAL_HEADER_SIZE || bytes.readUInt32LE(0) !== LOCAL_HEADER) {
    reject('not_xlsx');
  }

  const entries = readCentralDirectory(bytes);
  for (const entry of entries) {
    if (entry.hasUnicodePath) reject('corrupt');
    assertSafeName(entry.name);
  }
  const names = new Set(entries.map((entry) => entry.name));
  if (!REQUIRED_PARTS.every((part) => names.has(part))) reject('not_xlsx');

  let remaining = XLSX_MAX_UNCOMPRESSED_BYTES;
  let cells = 0;
  let rangeCells = 0;
  for (const entry of entries) {
    const data = inflate(bytes, entry, remaining);
    if (data.length > remaining) reject('too_large');
    if (data.length !== entry.uncompressedSize) reject('corrupt');
    remaining -= data.length;
    if (!WORKSHEET_PART.test(entry.name) && !EXCELJS_WORKSHEET.test(entry.name)) continue;
    const scan = scanWorksheet(data.toString('latin1'));
    if (scan.rangeCells === null) reject('corrupt');
    cells += scan.cells;
    rangeCells += scan.rangeCells;
    if (cells > XLSX_MAX_CELLS || rangeCells > XLSX_MAX_RANGE_CELLS) reject('too_large');
  }
}
