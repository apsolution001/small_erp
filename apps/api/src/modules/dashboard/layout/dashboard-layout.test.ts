/**
 * The signed-in user's own dashboard layout (`/api/dashboard/layout`): the default preset until a
 * layout is saved (nothing written by GET), PUT normalizes (packs) and round-trips, reset stores a
 * preset, widgets the user may not see are dropped on save and on read, and one user's layout is
 * never another user's or another company's.
 */
import {
  DASHBOARD_WIDGET_IDS,
  dashboardLayoutResponseSchema,
  presetLayout,
  type DashboardLayout,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { userDashboardLayouts } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../inventory/test-support.js';
import {
  roleIdByName,
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const LAYOUT = '/api/dashboard/layout';
const RESET = '/api/dashboard/layout/reset';

async function getLayout(user: SignedInUser): Promise<DashboardLayout> {
  const response = await user.browser.get(LAYOUT);
  expect(response.statusCode, response.body).toBe(200);
  return dashboardLayoutResponseSchema.parse(response.json());
}

async function putLayout(user: SignedInUser, body: object): Promise<DashboardLayout> {
  const response = await user.browser.request({ method: 'PUT', url: LAYOUT, payload: body });
  expect(response.statusCode, response.body).toBe(200);
  return dashboardLayoutResponseSchema.parse(response.json());
}

async function setRolePermissions(admin: SignedInUser, name: string, permissions: string[]) {
  const id = await roleIdByName(admin, name);
  const response = await admin.browser.request({
    method: 'PATCH',
    url: `/api/settings/roles/${id}`,
    payload: { name, permissions },
  });
  expect(response.statusCode, response.body).toBe(200);
}

describe.skipIf(testDatabaseUrl() === null)('dashboard layout (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let adminA: SignedInUser;
  let adminB: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    adminA = await signUpAdmin(app, 'Layout A');
    adminB = await signUpAdmin(app, 'Layout B');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  }, DB_HOOK_TIMEOUT_MS);

  const storedRows = (companyId: string) =>
    tdb.db
      .select({ userId: userDashboardLayouts.userId, preset: userDashboardLayouts.preset })
      .from(userDashboardLayouts)
      .where(eq(userDashboardLayouts.companyId, companyId));

  it('every layout route needs a session', async () => {
    const anonymous = new Browser(app);
    expect((await anonymous.get(LAYOUT)).statusCode).toBe(401);
    expect(
      (await anonymous.request({ method: 'PUT', url: LAYOUT, payload: { items: [] } })).statusCode,
    ).toBe(401);
    expect((await anonymous.post(RESET, { preset: 'owner' })).statusCode).toBe(401);
  });

  it('no saved layout: the default preset (owner for Admin), saved false, nothing written', async () => {
    const layout = await getLayout(adminA);
    expect(layout).toEqual({
      preset: 'owner',
      items: presetLayout('owner', DASHBOARD_WIDGET_IDS),
      saved: false,
    });
    expect(await storedRows(adminA.session.company.id)).toEqual([]);
  });

  it('a user who may see no widget gets an empty default layout', async () => {
    const staff = await signInWithRole(app, adminA, 'Staff');
    expect(await getLayout(staff)).toEqual({ preset: 'owner', items: [], saved: false });
  });

  it('a sales user starts on the sales preset', async () => {
    await addRole(adminA, 'Sales Desk', [
      'sales.invoice.view',
      'sales.order.view',
      'sales.deliveryChallan.view',
      'sales.quotation.view',
      'crm.followUp.view',
      'crm.opportunity.view',
    ]);
    const seller = await signInWithRole(app, adminA, 'Sales Desk');
    const layout = await getLayout(seller);
    expect(layout.preset).toBe('sales');
    expect(layout.saved).toBe(false);
    expect(layout.items.map((item) => item.i).sort()).toEqual(
      [
        'follow-ups-due',
        'my-quotations',
        'pending-sales-orders',
        'pipeline',
        'sales-last-6-months',
        'sales-this-month',
        'todays-challans',
      ].sort(),
    );
  });

  it('PUT stores the layout packed; GET returns exactly what PUT answered', async () => {
    const saved = await putLayout(adminA, {
      items: [
        { i: 'pipeline', x: 3, y: 30, w: 6, h: 7 },
        { i: 'sales-this-month', x: 0, y: 12, w: 3, h: 4 },
        { i: 'low-stock-count', x: 0, y: 40, w: 2, h: 3 },
      ],
    });
    expect(saved).toEqual({
      preset: 'owner',
      saved: true,
      items: [
        { i: 'sales-this-month', x: 0, y: 0, w: 3, h: 4 },
        { i: 'pipeline', x: 3, y: 0, w: 6, h: 7 },
        { i: 'low-stock-count', x: 0, y: 4, w: 2, h: 3 },
      ],
    });
    expect(await getLayout(adminA)).toEqual(saved);
    expect(await storedRows(adminA.session.company.id)).toEqual([
      { userId: adminA.session.user.id, preset: 'owner' },
    ]);
  });

  it('PUT of an empty layout is kept (the user removed every widget)', async () => {
    const user = await signInWithRole(app, adminA, 'Manager');
    expect((await putLayout(user, { items: [] })).items).toEqual([]);
    expect(await getLayout(user)).toEqual({ preset: 'owner', items: [], saved: true });
  });

  it('PUT refuses an invalid layout (400) and keeps the saved one', async () => {
    const before = await getLayout(adminA);
    const invalid = [
      [
        { i: 'sales-this-month', x: 0, y: 0, w: 3, h: 4 },
        { i: 'receivables-outstanding', x: 1, y: 1, w: 3, h: 4 },
      ],
      [
        { i: 'sales-this-month', x: 0, y: 0, w: 3, h: 4 },
        { i: 'sales-this-month', x: 6, y: 0, w: 3, h: 4 },
      ],
      [{ i: 'no-such-widget', x: 0, y: 0, w: 3, h: 4 }],
      [{ i: 'sales-this-month', x: 10, y: 0, w: 3, h: 4 }],
      [{ i: 'sales-this-month', x: 0, y: 0, w: 9, h: 4 }],
    ];
    for (const items of invalid) {
      const response = await adminA.browser.request({
        method: 'PUT',
        url: LAYOUT,
        payload: { items },
      });
      expect(response.statusCode, JSON.stringify(items)).toBe(400);
    }
    expect(await getLayout(adminA)).toEqual(before);
  });

  it('reset stores the preset layout; a later PUT keeps that preset', async () => {
    const response = await adminA.browser.post(RESET, { preset: 'sales' });
    expect(response.statusCode, response.body).toBe(200);
    const reset = dashboardLayoutResponseSchema.parse(response.json());
    expect(reset).toEqual({
      preset: 'sales',
      items: presetLayout('sales', DASHBOARD_WIDGET_IDS),
      saved: true,
    });
    expect(await getLayout(adminA)).toEqual(reset);

    const moved = await putLayout(adminA, {
      items: [{ i: 'sales-this-month', x: 0, y: 0, w: 3, h: 4 }],
    });
    expect(moved.preset).toBe('sales');
    expect((await getLayout(adminA)).preset).toBe('sales');

    expect((await adminA.browser.post(RESET, { preset: 'boss' })).statusCode).toBe(400);
  });

  it('widgets the user may not see are dropped on PUT', async () => {
    await addRole(adminA, 'Invoices Only', ['sales.invoice.view']);
    const user = await signInWithRole(app, adminA, 'Invoices Only');
    const saved = await putLayout(user, {
      items: [
        { i: 'sales-this-month', x: 0, y: 0, w: 3, h: 4 },
        { i: 'receivables-outstanding', x: 3, y: 0, w: 3, h: 4 },
        { i: 'pipeline', x: 0, y: 4, w: 6, h: 7 },
      ],
    });
    expect(saved.items).toEqual([{ i: 'sales-this-month', x: 0, y: 0, w: 3, h: 4 }]);
    expect((await getLayout(user)).items).toEqual(saved.items);
    // A reset places only visible widgets too.
    const reset = dashboardLayoutResponseSchema.parse(
      (await user.browser.post(RESET, { preset: 'owner' })).json(),
    );
    expect(reset.items.map((item) => item.i)).toEqual(['sales-this-month', 'sales-last-6-months']);
  });

  it('a widget whose permission is taken away disappears on the next GET', async () => {
    await addRole(adminA, 'Shrinking', ['sales.invoice.view', 'accounts.outstanding.view']);
    const user = await signInWithRole(app, adminA, 'Shrinking');
    await putLayout(user, {
      items: [
        { i: 'receivables-outstanding', x: 0, y: 0, w: 3, h: 4 },
        { i: 'sales-this-month', x: 3, y: 0, w: 3, h: 4 },
        { i: 'payables-outstanding', x: 0, y: 4, w: 3, h: 4 },
      ],
    });
    await setRolePermissions(adminA, 'Shrinking', ['sales.invoice.view']);
    expect(await getLayout(user)).toEqual({
      preset: 'owner',
      saved: true,
      items: [{ i: 'sales-this-month', x: 3, y: 0, w: 3, h: 4 }],
    });
  });

  it('each user has their own layout', async () => {
    const one = await signInWithRole(app, adminA, 'Manager', 'Manager One');
    const two = await signInWithRole(app, adminA, 'Manager', 'Manager Two');
    await putLayout(one, { items: [{ i: 'pipeline', x: 0, y: 0, w: 6, h: 7 }] });
    const theirs = await getLayout(two);
    expect(theirs.saved).toBe(false);
    expect(theirs.items).not.toEqual([{ i: 'pipeline', x: 0, y: 0, w: 6, h: 7 }]);
    await putLayout(two, { items: [{ i: 'low-stock-count', x: 0, y: 0, w: 3, h: 4 }] });
    expect((await getLayout(one)).items).toEqual([{ i: 'pipeline', x: 0, y: 0, w: 6, h: 7 }]);
  });

  it("another company never sees or changes company A's layout; a body company id is ignored", async () => {
    const beforeA = await getLayout(adminA);
    expect(await getLayout(adminB)).toMatchObject({ saved: false });

    await putLayout(adminB, {
      items: [{ i: 'payables-outstanding', x: 0, y: 0, w: 3, h: 4 }],
      companyId: adminA.session.company.id,
      company_id: adminA.session.company.id,
      userId: adminA.session.user.id,
    });
    expect(await getLayout(adminA)).toEqual(beforeA);
    expect((await getLayout(adminB)).items).toEqual([
      { i: 'payables-outstanding', x: 0, y: 0, w: 3, h: 4 },
    ]);
    const rowsB = await storedRows(adminB.session.company.id);
    expect(rowsB).toEqual([{ userId: adminB.session.user.id, preset: 'owner' }]);
    const rowsA = await storedRows(adminA.session.company.id);
    expect(rowsA.some((row) => row.userId === adminB.session.user.id)).toBe(false);
  });
});
