/** The three Excel exports on the test database: who may download, the filters, and the cells. */
import { API_BASE_PATH, PLATFORM_EXPORT_ROUTES } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { XLSX_CONTENT_TYPE } from '../../../core/export/xlsx.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { saveTestBillingSettings } from '../billing-settings/test-support.js';
import { ist, newAccount, orgEvent, refused, type Account } from '../login-audit/test-support.js';

const urlOf = (name: keyof typeof PLATFORM_EXPORT_ROUTES) =>
  `${API_BASE_PATH}${PLATFORM_EXPORT_ROUTES[name]}`;

describe.skipIf(testDatabaseUrl() === null)('platform exports (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let team: SignedInPlatformUser;
  let a: Account;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
    team = await signInPlatformUser(app);
    await saveTestBillingSettings(tdb.db, team.id);
    a = await newAccount(app, 'Export Steel', 'Asha Export');
    await newAccount(app, 'Export Plastics', 'Bala Export');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** The sheet as one record per row, by header. */
  async function download(name: keyof typeof PLATFORM_EXPORT_ROUTES, query: string) {
    const response = await team.browser.get(`${urlOf(name)}?${query}`);
    expect(response.statusCode, response.body.slice(0, 200)).toBe(200);
    expect(response.headers['content-type']).toBe(XLSX_CONTENT_TYPE);
    expect(response.headers['content-disposition']).toMatch(/^attachment; filename=".+\.xlsx"$/);
    const [headers = [], ...rows] = await readXlsxRows(response.rawPayload);
    return rows.map((row) =>
      Object.fromEntries(headers.map((header, n) => [header, row[n] ?? ''])),
    );
  }

  it('401 without a platform session and with an organization session', async () => {
    for (const name of ['organizations', 'payments', 'loginAudit'] as const) {
      const anonymous = await app.inject({ method: 'GET', url: urlOf(name) });
      expect(anonymous.statusCode, name).toBe(401);
      expect((await a.browser.get(urlOf(name))).statusCode, name).toBe(401);
    }
  });

  it('organizations: all rows of the filters, whatever the page size', async () => {
    const rows = await download('organizations', 'q=Export&sort=name&page=2&pageSize=1');
    expect(rows.map((row) => row.Name)).toEqual(['Export Plastics', 'Export Steel']);
    expect(rows[1]).toMatchObject({ Status: 'Trial', Health: 'In use', 'Total users': '1' });
  });

  it('payments: labels, GST and amounts as numbers', async () => {
    const paid = await team.browser.post(`/api/platform/organizations/${a.companyId}/payments`, {
      kind: 'SUBSCRIPTION',
      seats: 5,
      months: 1,
      amount: '472.00',
      receivedOn: new Date().toISOString().slice(0, 10),
      mode: 'UPI',
      reference: '000123',
    });
    expect(paid.statusCode, paid.body).toBe(201);
    const rows = await download('payments', 'q=Export%20Steel');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      Organization: 'Export Steel',
      Mode: 'UPI',
      Source: 'By hand',
      Reference: '000123',
      Amount: '472',
    });
  });

  it('login audit: the rows of the day, in India time', async () => {
    const day = '2033-05-10';
    await orgEvent(tdb.db, null, {
      action: 'auth.login.failed',
      at: ist(day, '00:15:30'),
      ip: '10.9.9.9',
      changes: refused('unknown_email', 'nobody@example.com'),
    });
    await orgEvent(tdb.db, null, { action: 'auth.login.failed', at: ist('2033-05-11') });
    const rows = await download('loginAudit', `from=${day}&to=${day}`);
    expect(rows).toEqual([
      {
        Time: '2033-05-10 00:15:30',
        User: '',
        Email: 'nobody@example.com',
        Organization: '',
        Result: 'Failed',
        Details: 'Unknown email',
        'IP address': '10.9.9.9',
        Device: '',
      },
    ]);
  });
});
