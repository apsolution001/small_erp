/**
 * Daily production screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping, Copy to New, server-error placement, the menu entry and the stock ledger link.
 */
import type { DailyProduction, DailyProductionRow, PermissionKey } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { ApiError } from '@/core/api/api-error';
import { visibleMenu } from '@/core/layout/menu';
import { optionsQuery } from '@/core/options/options';
import { ledgerDocumentPage } from '@/modules/inventory/stock-ledger/ledger-documents';
import { shiftApi } from '@/modules/masters/shift/shift.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { dailyProductionApi, dailyProductionPaths } from './daily-production.api';
import {
  copyToNewValues,
  dailyProductionFormErrors,
  emptyDailyProductionValues,
  postSectionErrors,
  sectionErrorTarget,
  toDailyProductionFormValues,
  toDailyProductionInput,
  withSectionMessages,
} from './daily-production-form';
import { DailyProductionCreatePage, DailyProductionEditPage } from './DailyProductionFormPage';
import { DailyProductionListPage } from './DailyProductionListPage';
import { DailyProductionViewPage } from './DailyProductionViewPage';

const MAIN = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const FLOOR = { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', code: 'FLR', name: 'Shop floor' };
const BRACKET = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'FG-01',
  name: 'Bracket',
  uomCode: 'NOS',
  uomDecimals: 0,
};
const STEEL = {
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
  code: 'RM-01',
  name: 'Steel sheet',
  uomCode: 'KG',
  uomDecimals: 3,
};
const OFFCUT = {
  id: '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d',
  code: 'SC-01',
  name: 'Offcuts',
  uomCode: 'KG',
  uomDecimals: 3,
};

const DAY = { id: '7b6c5d4e-3f2a-4b1c-9d0e-8f7a6b5c4d3e', name: 'Day' };
const NIGHT = { id: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', name: 'Night' };
const POSTED: DailyProduction = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'PRD-1226-0003',
  documentDate: '2026-12-05',
  shift: NIGHT,
  notes: 'Line 2',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  postedAt: '2026-12-05T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  fgLines: [
    {
      id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
      lineNo: 1,
      item: BRACKET,
      warehouse: MAIN,
      bin: null,
      qty: '120.000',
    },
  ],
  rmLines: [
    {
      id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
      lineNo: 1,
      item: STEEL,
      warehouse: FLOOR,
      bin: null,
      qty: '45.500',
    },
  ],
  scrapLines: [
    {
      id: '0d1e2f3a-4b5c-4d6e-9f7a-8b9c0d1e2f3a',
      lineNo: 1,
      item: OFFCUT,
      warehouse: MAIN,
      bin: null,
      qty: '1.250',
    },
  ],
};
const DRAFT: DailyProduction = {
  ...POSTED,
  id: '2f3a4b5c-6d7e-4f8a-9b0c-1d2e3f4a5b6c',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const ROW: DailyProductionRow = {
  ...POSTED,
  finishedGoods: [{ item: BRACKET, warehouse: MAIN, qty: '120.000' }],
};

const withRecord = (entry: DailyProduction) => (client: QueryClient) => {
  client.setQueryData(dailyProductionApi.keys.detail(entry.id), entry);
};

const withOneWarehouse = (client: QueryClient) => {
  const answer = { items: [{ ...MAIN, isActive: true }], truncated: false };
  client.setQueryData([...warehouseApi.options.key, optionsQuery('', null)], answer);
  client.setQueryData([...warehouseApi.options.key, optionsQuery('', MAIN.id)], answer);
};

const withTwoWarehouses = (client: QueryClient) => {
  const answer = {
    items: [
      { ...MAIN, isActive: true },
      { ...FLOOR, isActive: true },
    ],
    truncated: false,
  };
  client.setQueryData([...warehouseApi.options.key, optionsQuery('', null)], answer);
  client.setQueryData([...warehouseApi.options.key, optionsQuery('', MAIN.id)], answer);
  client.setQueryData([...warehouseApi.options.key, optionsQuery('', FLOOR.id)], answer);
};

/** The shift dropdown's options, as asked for with nothing chosen and with the saved shift. */
const withShifts = (client: QueryClient) => {
  const answer = {
    items: [DAY, NIGHT].map((shift) => ({ ...shift, code: null, isActive: true })),
    truncated: false,
  };
  client.setQueryData([...shiftApi.options.key, optionsQuery('', null)], answer);
  client.setQueryData([...shiftApi.options.key, optionsQuery('', NIGHT.id)], answer);
};

/** What the closed shift dropdown shows. */
function shownShift(html: string): string | undefined {
  const button = /<button[^>]*id="shiftId"[^>]*>(.*?)<\/button>/s.exec(html)?.[1];
  return button?.replace(/<[^>]*>/g, '');
}

const both =
  (...fills: ((client: QueryClient) => void)[]) =>
  (client: QueryClient) => {
    for (const fill of fills) fill(client);
  };

const PERMISSIONS: PermissionKey[] = [
  'production.dailyProduction.view',
  'production.dailyProduction.create',
  'production.dailyProduction.edit',
  'production.dailyProduction.post',
  'production.dailyProduction.cancel',
];

describe('Daily production list page', () => {
  const routes: RouteObject[] = [
    { path: '/production/daily-production', element: <DailyProductionListPage /> },
  ];

  it('shows date, number, finished goods with quantities, warehouse, status and Copy to New', () => {
    const html = renderPage(
      '/production/daily-production',
      testSession([...PERMISSIONS]),
      routes,
      (client) => {
        client.setQueryData(dailyProductionApi.keys.list(toDocumentListQuery(defaultListState())), {
          items: [ROW, { ...ROW, ...DRAFT, finishedGoods: [] }],
          total: 2,
          page: 1,
          pageSize: 50,
        });
      },
    );
    expect(html).toContain('05 Dec 2026');
    expect(html).toContain('PRD-1226-0003');
    expect(html).toContain('FG-01 Bracket — 120 NOS');
    expect(html).toContain('Main store');
    expect(html).toContain('Draft');
    expect(html).toContain(`href="${dailyProductionPaths.copy(POSTED.id)}"`);
    expect(html).toContain('New production entry');
    expect(html).toContain('All items');
    expect(html).not.toContain('Export Excel');
  });

  it('hides Copy to New and New without the create permission', () => {
    const html = renderPage(
      '/production/daily-production',
      testSession(['production.dailyProduction.view']),
      routes,
      (client) => {
        client.setQueryData(dailyProductionApi.keys.list(toDocumentListQuery(defaultListState())), {
          items: [ROW],
          total: 1,
          page: 1,
          pageSize: 50,
        });
      },
    );
    expect(html).toContain('PRD-1226-0003');
    expect(html).not.toContain(`href="${dailyProductionPaths.copy(POSTED.id)}"`);
    expect(html).not.toContain('New production entry');
  });
});

describe('Daily production view page', () => {
  const routes: RouteObject[] = [
    { path: '/production/daily-production/:id', element: <DailyProductionViewPage /> },
  ];

  it('shows the three sections in their units, the warehouse of each line, Copy to New and Cancel', () => {
    const html = renderPage(
      `/production/daily-production/${POSTED.id}`,
      testSession(PERMISSIONS),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('PRD-1226-0003');
    for (const text of [
      'Finished goods',
      'Raw material used',
      'Scrap generated',
      '120 NOS',
      '45.500 KG',
      '1.250 KG',
      'Shop floor',
      'Main store',
      'Night',
      'Line 2',
      'Copy to New',
      'Cancel document',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain(`href="${dailyProductionPaths.copy(POSTED.id)}"`);
  });

  it('offers Edit, Delete and Post on a draft', () => {
    const html = renderPage(
      `/production/daily-production/${DRAFT.id}`,
      testSession(PERMISSIONS),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft production entry');
    expect(html).toContain(`href="/production/daily-production/${DRAFT.id}/edit"`);
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });
});

describe('Daily production form page', () => {
  it('with one warehouse, opens one FG and one RM line in it, read-only', () => {
    const html = renderPage(
      '/production/daily-production/new',
      testSession([], true),
      [{ path: '/production/daily-production/new', element: <DailyProductionCreatePage /> }],
      withOneWarehouse,
    );
    expect(html).toContain('New production entry');
    for (const id of [
      'documentDate',
      'shiftId',
      'notes',
      'fgLines[0].warehouseId',
      'rmLines[0].warehouseId',
      'fgLines[0].itemId',
      'fgLines[0].qty',
      'rmLines[0].itemId',
      'rmLines[0].qty',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="scrapLines[0].itemId"');
    expect(html).toContain('MAIN — Main store');
    expect(html).toMatch(/id="rmLines\[0\]\.warehouseId"[^>]*disabled/);
    expect(html).toMatch(/id="fgLines\[0\]\.warehouseId"[^>]*disabled/);
    expect(html).toContain('Remarks');
    // Save as template is beside Save draft and Cancel.
    expect(html.indexOf('Save as template')).toBeGreaterThan(html.indexOf('Save draft'));
  });

  it('with several warehouses, the user picks one on each line', () => {
    const html = renderPage(
      '/production/daily-production/new',
      testSession([], true),
      [{ path: '/production/daily-production/new', element: <DailyProductionCreatePage /> }],
      withTwoWarehouses,
    );
    expect(html).not.toMatch(/id="rmLines\[0\]\.warehouseId"[^>]*disabled/);
    expect(html).toContain('Choose a warehouse');
  });

  it('Copy to New opens with the items and warehouses of the entry and empty quantities', () => {
    const html = renderPage(
      dailyProductionPaths.copy(POSTED.id),
      testSession([], true),
      [{ path: '/production/daily-production/new', element: <DailyProductionCreatePage /> }],
      both(withRecord(POSTED), withTwoWarehouses, withShifts),
    );
    expect(html).toContain('New production entry (copy of PRD-1226-0003)');
    expect(html).toContain('id="scrapLines[0].itemId"');
    expect(html).toContain('NOS');
    expect(html).not.toContain('value="120"');
    expect(html).not.toContain('value="45.500"');
    expect(shownShift(html)).toBe('No shift');
    expect(html).not.toContain('Night');
  });

  it('an invalid copy id shows "not found"', () => {
    const html = renderPage(
      '/production/daily-production/new?copyFrom=nope',
      testSession([], true),
      [{ path: '/production/daily-production/new', element: <DailyProductionCreatePage /> }],
      withOneWarehouse,
    );
    expect(html).toContain('Not found');
  });

  it('opens a draft with its values and refuses a posted one', () => {
    const editRoutes: RouteObject[] = [
      { path: '/production/daily-production/:id/edit', element: <DailyProductionEditPage /> },
    ];
    const draft = renderPage(
      `/production/daily-production/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      both(withRecord(DRAFT), withTwoWarehouses, withShifts),
    );
    expect(draft).toContain('Edit draft production entry');
    expect(draft).toContain('value="45.500"');
    expect(shownShift(draft)).toBe('Night');

    const posted = renderPage(
      `/production/daily-production/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      both(withRecord(POSTED), withTwoWarehouses),
    );
    expect(posted).toContain('can&#x27;t be edited');
  });
});

describe('daily production form values', () => {
  it('starts dated today with one empty FG and RM line and no scrap line', () => {
    expect(emptyDailyProductionValues('2026-12-11', MAIN.id)).toEqual({
      documentDate: '2026-12-11',
      shiftId: '',
      notes: '',
      fgLines: [{ itemId: '', warehouseId: MAIN.id, binId: '', qty: '' }],
      rmLines: [{ itemId: '', warehouseId: MAIN.id, binId: '', qty: '' }],
      scrapLines: [],
    });
    expect(emptyDailyProductionValues('2026-12-11', null).rmLines[0]?.warehouseId).toBe('');
  });

  it('Copy to New keeps items and their warehouses, clears quantities, shift and remarks, dates today', () => {
    expect(copyToNewValues(POSTED, '2026-12-11')).toEqual({
      documentDate: '2026-12-11',
      shiftId: '',
      notes: '',
      fgLines: [{ itemId: BRACKET.id, warehouseId: MAIN.id, binId: '', qty: '' }],
      rmLines: [{ itemId: STEEL.id, warehouseId: FLOOR.id, binId: '', qty: '' }],
      scrapLines: [{ itemId: OFFCUT.id, warehouseId: MAIN.id, binId: '', qty: '' }],
    });
    // The source is never changed.
    expect(POSTED.fgLines[0]?.qty).toBe('120.000');
  });

  it('round-trips a draft into the API input', () => {
    expect(toDailyProductionInput(toDailyProductionFormValues(DRAFT))).toEqual({
      documentDate: '2026-12-05',
      shiftId: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b',
      notes: 'Line 2',
      fgLines: [{ itemId: BRACKET.id, warehouseId: MAIN.id, binId: null, qty: '120.000' }],
      rmLines: [{ itemId: STEEL.id, warehouseId: FLOOR.id, binId: null, qty: '45.500' }],
      scrapLines: [{ itemId: OFFCUT.id, warehouseId: MAIN.id, binId: null, qty: '1.250' }],
    });
  });
});

describe('daily production server errors', () => {
  const invalid = (fields: { path: string; message: string }[]) =>
    new ApiError(400, 'validation_failed', 'Some fields are not valid.', { fields });
  const counts = { fgLines: 1, rmLines: 2, scrapLines: 0 };

  it('puts line messages under their cell, section messages under the section', () => {
    expect(sectionErrorTarget('rmLines[1].qty', counts)).toBe('rmLines[1].qty');
    expect(sectionErrorTarget('rmLines[1]', counts)).toBe('rmLines[1].itemId');
    expect(sectionErrorTarget('rmLines[2].qty', counts)).toBeNull();
    expect(sectionErrorTarget('scrapLines[0].itemId', counts)).toBeNull();

    const errors = dailyProductionFormErrors(
      invalid([
        { path: 'fgLines.0.itemId', message: 'Choose a finished good item.' },
        { path: 'rmLines.1.qty', message: 'KG allows at most 3 decimals.' },
        { path: 'scrapLines', message: 'Use at most 200 lines.' },
        { path: 'rmLines.0.warehouseId', message: 'Choose a warehouse.' },
      ]),
      counts,
    );
    expect(errors).toEqual({
      fields: {
        'fgLines[0].itemId': 'Choose a finished good item.',
        'rmLines[1].qty': 'KG allows at most 3 decimals.',
        scrapLines: 'Use at most 200 lines.',
        'rmLines[0].warehouseId': 'Choose a warehouse.',
      },
      form: null,
    });
  });

  it('a message for a line that is not on the screen goes to the Alert', () => {
    const errors = dailyProductionFormErrors(
      invalid([{ path: 'scrapLines.4.qty', message: 'Enter a quantity.' }]),
      counts,
    );
    expect(errors.form).toBe('Some fields are not valid.');
  });

  it('a refused post names the section and line, and marks the line', () => {
    const error = invalid([
      { path: 'fgLines.0.itemId', message: 'Item FG-01 is inactive. Choose an active one.' },
    ]);
    expect(postSectionErrors(error)).toEqual({
      fgLines: { 0: 'Item FG-01 is inactive. Choose an active one.' },
      rmLines: {},
      scrapLines: {},
    });
    const named = withSectionMessages(error);
    expect(named).toBeInstanceOf(ApiError);
    expect((named as ApiError).message).toBe(
      'Finished goods, line 1: Item FG-01 is inactive. Choose an active one.',
    );
    const shortage = new ApiError(422, 'insufficient_stock', 'Only 4 KG of Steel sheet.', {
      shortages: [],
    });
    expect(withSectionMessages(shortage)).toBe(shortage);
  });
});

describe('daily production in the menu and the stock ledger', () => {
  it('shows Daily production under Production to a user who can view it', () => {
    const groups = visibleMenu({
      role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Shop', isAdmin: false },
      permissions: ['production.dailyProduction.view'],
    });
    expect(groups.map((group) => [group.id, group.items.map((item) => item.path)])).toEqual([
      ['production', ['/production/daily-production']],
    ]);
  });

  it('links a production ledger row to its entry', () => {
    expect(ledgerDocumentPage('dailyProduction', POSTED.id)).toEqual({
      to: `/production/daily-production/${POSTED.id}`,
      permission: 'production.dailyProduction.view',
    });
  });
});
