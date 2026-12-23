/**
 * Test helpers for the Excel import tests (no test framework imports): build an .xlsx, send it to
 * the preview or the import route, and read the answer, checked with the shared schemas.
 *
 *   const file = await xlsx('Items', [['Code', 'Name', …], ['RM-1', 'Steel', …]]);
 *   expect((await preview(admin, 'items', file)).errors).toEqual([]);
 *   expect((await imported(admin, 'items', file)).imported).toBe(1);
 */
import {
  importPreviewSchema,
  importRefusedDetailsSchema,
  importResultSchema,
  type ImportPreview,
} from '@erp/shared';
import ExcelJS from 'exceljs';
import type { LightMyRequestResponse } from 'fastify';
import { errorOf, expectStatus } from '../documents/test-support.js';
import { multipartBody } from '../settings/company/company-logo.test-support.js';
import type { SignedInUser } from '../settings/users/test-support.js';

export { errorOf, expectStatus } from '../documents/test-support.js';

export const IMPORTS_URL = '/api/imports';

export type Cell = string | number | Date | null;

export async function xlsx(sheet: string, rows: readonly Cell[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(sheet);
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** Uploads a file; the raw response (the test checks its status). */
export function send(
  as: SignedInUser,
  url: string,
  bytes: Buffer,
  fileName = 'data.xlsx',
): Promise<LightMyRequestResponse> {
  const body = multipartBody([
    {
      name: 'file',
      filename: fileName,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      data: bytes,
    },
  ]);
  return as.browser.request({ method: 'POST', url, payload: body.payload, headers: body.headers });
}

export async function preview(
  as: SignedInUser,
  path: string,
  bytes: Buffer,
): Promise<ImportPreview> {
  const response = await send(as, `${IMPORTS_URL}/${path}/preview`, bytes);
  expectStatus(response, 200);
  return importPreviewSchema.parse(response.json());
}

export async function imported(as: SignedInUser, path: string, bytes: Buffer, fileName?: string) {
  const response = await send(as, `${IMPORTS_URL}/${path}`, bytes, fileName);
  expectStatus(response, 200);
  return importResultSchema.parse(response.json());
}

/** The preview carried by a refused import (400 `validation_failed`). */
export async function refused(
  as: SignedInUser,
  path: string,
  bytes: Buffer,
): Promise<ImportPreview> {
  const response = await send(as, `${IMPORTS_URL}/${path}`, bytes);
  expectStatus(response, 400);
  const error = errorOf(response);
  if (error.code !== 'validation_failed') {
    throw new Error(`Expected validation_failed, got ${error.code}`);
  }
  return importRefusedDetailsSchema.parse(error.details).import;
}
