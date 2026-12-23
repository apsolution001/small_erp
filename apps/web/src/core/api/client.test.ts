import { healthResponseSchema } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from './api-error';
import { createApiClient, filenameFromDisposition } from './client';

const HEALTHY = { status: 'ok', uptimeSeconds: 5, database: 'up', redis: 'up' };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function clientAnswering(response: () => Response | Promise<Response>, calls: string[] = []) {
  return createApiClient({
    baseUrl: 'http://api.test/api',
    validateResponses: true,
    fetch: (input) => {
      calls.push(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(response());
    },
  });
}

describe('api client', () => {
  it('returns the parsed body and builds the URL with the query', async () => {
    const calls: string[] = [];
    const api = clientAnswering(() => jsonResponse(200, HEALTHY), calls);
    const health = await api.get('/health', healthResponseSchema, {
      query: { q: 'rod', empty: '', missing: undefined },
    });
    expect(health).toEqual(HEALTHY);
    expect(calls).toEqual(['http://api.test/api/health?q=rod']);
  });

  it('turns the shared error body into an ApiError with code and details', async () => {
    const api = clientAnswering(() =>
      jsonResponse(422, {
        error: {
          code: 'insufficient_stock',
          message: 'Only 4 left.',
          details: { available: 4 },
        },
      }),
    );
    const error = await api.get('/health', healthResponseSchema).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: 'insufficient_stock',
      message: 'Only 4 left.',
      details: { available: 4 },
      isClientError: true,
    });
  });

  it('reports a response that breaks the schema as invalid_response', async () => {
    const api = clientAnswering(() => jsonResponse(200, { status: 'ok' }));
    await expect(api.get('/health', healthResponseSchema)).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('reports a failed fetch as network_error', async () => {
    const api = createApiClient({
      baseUrl: 'http://api.test/api',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    await expect(api.get('/health', healthResponseSchema)).rejects.toMatchObject({
      code: 'network_error',
      isNetwork: true,
    });
  });
});

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** The start of a real .xlsx (a ZIP: `PK\x03\x04`) plus bytes that are not valid UTF-8 text. */
const XLSX_BYTES = new Uint8Array([
  0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x08, 0xff, 0xfe, 0x80,
]);

describe('api client download', () => {
  it('returns the binary file unchanged and its name, sending the query', async () => {
    const calls: string[] = [];
    const api = clientAnswering(
      () =>
        new Response(XLSX_BYTES, {
          status: 200,
          headers: {
            'content-type': XLSX_TYPE,
            'content-disposition': 'attachment; filename="units-2026-12-09.xlsx"',
          },
        }),
      calls,
    );
    const file = await api.download('/masters/uoms/export', 'units.xlsx', {
      query: { status: 'all', q: 'k' },
    });
    expect(file.filename).toBe('units-2026-12-09.xlsx');
    expect(file.blob.type).toBe(XLSX_TYPE);
    expect(new Uint8Array(await file.blob.arrayBuffer())).toEqual(XLSX_BYTES);
    expect(calls).toEqual(['http://api.test/api/masters/uoms/export?status=all&q=k']);
  });

  it('turns an error answer into an ApiError (e.g. no export permission)', async () => {
    const api = clientAnswering(() =>
      jsonResponse(403, { error: { code: 'forbidden', message: 'No permission.' } }),
    );
    await expect(api.download('/masters/uoms/export', 'units.xlsx')).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    });
  });
});

describe('filenameFromDisposition', () => {
  it.each([
    [null, 'units.xlsx'],
    ['attachment', 'units.xlsx'],
    ['attachment; filename="a.xlsx"', 'a.xlsx'],
    ['attachment; filename=b.xlsx', 'b.xlsx'],
    ['attachment; filename*=UTF-8\'\'%E0%A4%85.xlsx; filename="x.xlsx"', 'अ.xlsx'],
    ["attachment; filename*=UTF-8''%E0%A4", 'units.xlsx'],
    ['attachment; filename="../../etc/passwd"', 'passwd'],
    ['attachment; filename="..\\..\\boot.ini"', 'boot.ini'],
    ['attachment; filename=".."', 'units.xlsx'],
    ['attachment; filename=""', 'units.xlsx'],
  ])('%j → %j', (header, expected) => {
    expect(filenameFromDisposition(header, 'units.xlsx')).toBe(expected);
  });
});
