/**
 * Item master (copied from the UOM reference test): CRUD with the unit embedded, duplicate code
 * (any case), the unit rules (active, same company, saved inactive unit may stay), the reorder
 * level's decimals vs. the unit, list filters (itemType / status / search / sort / paging),
 * options, Excel export, next code, cross-company isolation and permissions. GST rates and tax
 * types, buying defaults, barcodes and the photo have their own test files in this folder.
 */
import {
  apiErrorBodySchema,
  itemListResponseSchema,
  itemSchema,
  nextCodeResponseSchema,
  OPTIONS_LIMIT,
  optionsResponseSchema,
  uomSchema,
  type Item,
  type ItemInput,
  type Uom,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, items } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser } from '../../../core/auth/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { decimalsMessage, toScale, usedDecimals } from './item.service.js';
import { insertOldRateItem } from './test-support.js';

const BASE = '/api/masters/items';
const UOMS = '/api/masters/uoms';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

async function createUnit(as: SignedInUser, code: string, decimals = 0): Promise<Uom> {
  const response = await as.browser.post(UOMS, { code, name: `${code} unit`, decimals });
  expect(response.statusCode, response.body).toBe(201);
  return uomSchema.parse(response.json());
}

describe('item decimal helpers', () => {
  it('canonicalises text decimals without float rounding', () => {
    expect(toScale('007.5', 2)).toBe('7.50');
    expect(toScale('0', 3)).toBe('0.000');
    expect(toScale('9999999999999.99', 2)).toBe('9999999999999.99');
    expect(toScale('12.000', 0)).toBe('12');
  });

  it('counts only the decimals that carry a value', () => {
    expect(usedDecimals('12')).toBe(0);
    expect(usedDecimals('12.000')).toBe(0);
    expect(usedDecimals('12.500')).toBe(1);
    expect(usedDecimals('0.125')).toBe(3);
  });

  it('names the unit and the allowed decimals', () => {
    expect(decimalsMessage('NOS', 0)).toBe('NOS allows no decimals.');
    expect(decimalsMessage('MTR', 1)).toBe('MTR allows at most 1 decimal.');
    expect(decimalsMessage('KG', 3)).toBe('KG allows at most 3 decimals.');
  });
});

describe.skipIf(testDatabaseUrl() === null)('Item master (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let nos: Uom;
  let kg: Uom;
  let mtr: Uom;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Items Co');
    nos = await createUnit(admin, 'NOS', 0);
    kg = await createUnit(admin, 'KG', 3);
    mtr = await createUnit(admin, 'MTR', 2);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function input(code: string, overrides: Partial<ItemInput> = {}): ItemInput {
    return { code, name: `Item ${code}`, itemType: 'RM', uomId: nos.id, gstRate: 18, ...overrides };
  }

  async function create(
    as: SignedInUser,
    code: string,
    overrides: Partial<ItemInput> = {},
  ): Promise<Item> {
    const response = await as.browser.post(BASE, input(code, overrides));
    expect(response.statusCode, response.body).toBe(201);
    return itemSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, payload: ItemInput) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload });
  }

  describe('create, read, update', () => {
    it('creates with the unit embedded, decimals as text and GST as a number, audited', async () => {
      const steel = await create(admin, ' rm-steel ', {
        name: 'Steel rod',
        uomId: kg.id,
        hsnCode: '7214',
        gstRate: 18,
        salePrice: '120.5',
        purchasePrice: '0099',
        reorderLevel: '12.25',
        description: '  8 mm  ',
      });
      expect(steel).toMatchObject({
        code: 'RM-STEEL',
        name: 'Steel rod',
        itemType: 'RM',
        uom: { id: kg.id, code: 'KG', name: 'KG unit', decimals: 3 },
        hsnCode: '7214',
        gstRate: 18,
        salePrice: '120.50',
        purchasePrice: '99.00',
        reorderLevel: '12.250',
        description: '8 mm',
        isActive: true,
      });
      expect((await admin.browser.get(`${BASE}/${steel.id}`)).json()).toEqual(steel);

      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.item.create'), eq(auditLog.entityId, steel.id)));
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        companyId: admin.session.company.id,
        outcome: 'success',
        changes: {
          code: { to: 'RM-STEEL' },
          uomId: { to: kg.id },
          gstRate: { to: 18 },
          salePrice: { to: '120.50' },
          reorderLevel: { to: '12.250' },
          taxType: { to: 'TAXABLE' },
          minOrderQty: { to: '0.000' },
        },
      });
      const [row] = await tdb.db.select().from(items).where(eq(items.id, steel.id));
      expect(row?.createdBy).toBe(admin.session.user.id);
    });

    it('optional fields default to empty / zero', async () => {
      const bare = await create(admin, 'BARE');
      expect(bare).toMatchObject({
        isSales: true,
        hsnCode: null,
        salePrice: '0.00',
        purchasePrice: '0.00',
        reorderLevel: '0.000',
        description: null,
        taxType: 'TAXABLE',
        defaultSupplier: null,
        minOrderQty: '0.000',
        defaultWarehouse: null,
        brand: null,
        partNumber: null,
        barcode: null,
        secondUom: null,
        secondUomFactor: null,
        photoUpdatedAt: null,
      });
    });

    it('a duplicate code in any case is a field error on code; other companies may reuse it', async () => {
      await create(admin, 'DUP-1');
      const response = await admin.browser.post(BASE, input('dup-1'));
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('validation_failed');
      expect(fieldsOf(response)).toEqual([
        {
          path: 'code',
          code: 'duplicate',
          message: 'Code DUP-1 is already used by another item. Use a different code.',
        },
      ]);
      const other = await signUpAdmin(app, 'Other Items Co');
      const otherUnit = await createUnit(other, 'NOS');
      await create(other, 'DUP-1', { uomId: otherUnit.id });
    });

    it('validates input on the server with per-field errors', async () => {
      const response = await admin.browser.post(BASE, {
        code: 'bad code!',
        name: '',
        itemType: 'TOOL',
        uomId: 'nope',
        hsnCode: '12',
        gstRate: 7,
        salePrice: '-1',
        purchasePrice: '1.234',
        reorderLevel: 'x',
      });
      expect(response.statusCode).toBe(400);
      const paths = fieldsOf(response).map((f) => f.path);
      expect(paths.sort()).toEqual([
        'code',
        'gstRate',
        'hsnCode',
        'itemType',
        'name',
        'purchasePrice',
        'reorderLevel',
        'salePrice',
        'uomId',
      ]);
    });

    it('updates, audits only real changes, and saving the same values writes nothing', async () => {
      // Saved before 12% ended: a new item can't take that rate any more.
      const pipe = await insertOldRateItem(tdb.db, admin, {
        code: 'PIPE',
        uomId: mtr.id,
        gstRate: 12,
        salePrice: '100',
      });
      // Same values in another text form ("100.0" vs stored "100.00", 12 vs "12.00"): no change.
      const same = await patch(
        admin,
        pipe.id,
        input('pipe', { name: 'Item PIPE', uomId: mtr.id, salePrice: '100.0', gstRate: 12 }),
      );
      expect(same.statusCode, same.body).toBe(200);
      const updates = () =>
        tdb.db
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.action, 'masters.item.update'), eq(auditLog.entityId, pipe.id)));
      expect(await updates()).toHaveLength(0);

      const changed = await patch(
        admin,
        pipe.id,
        input('PIPE', { uomId: mtr.id, salePrice: '100', gstRate: 18, itemType: 'FG' }),
      );
      expect(changed.statusCode, changed.body).toBe(200);
      expect(itemSchema.parse(changed.json())).toMatchObject({ gstRate: 18, itemType: 'FG' });
      const [audit] = await updates();
      expect(audit?.changes).toEqual({
        itemType: { from: 'RM', to: 'FG' },
        gstRate: { from: 12, to: 18 },
      });
    });

    it('refuses an update to a code another item uses', async () => {
      const a = await create(admin, 'CLASH-A');
      await create(admin, 'CLASH-B');
      const clash = await patch(admin, a.id, input('clash-b'));
      expect(clash.statusCode).toBe(400);
      expect(fieldsOf(clash)).toEqual([expect.objectContaining({ path: 'code' })]);
    });

    it('an unknown or malformed id is 404', async () => {
      expect((await admin.browser.get(`${BASE}/not-a-uuid`)).statusCode).toBe(404);
      expect(
        (await admin.browser.get(`${BASE}/00000000-0000-4000-8000-000000000000`)).statusCode,
      ).toBe(404);
    });
  });

  describe('unit rules', () => {
    it('refuses an inactive unit, another company’s unit and an unknown unit on create', async () => {
      const box = await createUnit(admin, 'BOXU');
      await admin.browser.post(`${UOMS}/${box.id}/deactivate`);
      const inactive = await admin.browser.post(BASE, input('U-INACTIVE', { uomId: box.id }));
      expect(inactive.statusCode).toBe(400);
      expect(fieldsOf(inactive)).toEqual([
        {
          path: 'uomId',
          code: 'reference_inactive',
          message: 'Unit BOXU is inactive. Choose an active one.',
        },
      ]);

      const stranger = await signUpAdmin(app, 'Unit Owner Co');
      const theirs = await createUnit(stranger, 'THEIRS');
      const foreign = await admin.browser.post(BASE, input('U-FOREIGN', { uomId: theirs.id }));
      expect(foreign.statusCode).toBe(400);
      expect(fieldsOf(foreign)).toEqual([
        {
          path: 'uomId',
          code: 'reference_not_found',
          message: 'Unit not found. Choose one from the list.',
        },
      ]);

      const unknown = await admin.browser.post(
        BASE,
        input('U-UNKNOWN', { uomId: '00000000-0000-4000-8000-000000000000' }),
      );
      expect(unknown.statusCode).toBe(400);
      expect(fieldsOf(unknown)[0]?.code).toBe('reference_not_found');
    });

    it('keeps a saved unit that was deactivated later, but refuses switching to an inactive one', async () => {
      const roll = await createUnit(admin, 'ROLL');
      const tape = await create(admin, 'TAPE', { uomId: roll.id });
      await admin.browser.post(`${UOMS}/${roll.id}/deactivate`);

      const rename = await patch(admin, tape.id, input('TAPE', { uomId: roll.id, name: 'Tape' }));
      expect(rename.statusCode, rename.body).toBe(200);
      expect(itemSchema.parse(rename.json()).uom.id).toBe(roll.id);

      const coil = await createUnit(admin, 'COIL');
      await admin.browser.post(`${UOMS}/${coil.id}/deactivate`);
      const swap = await patch(admin, tape.id, input('TAPE', { uomId: coil.id, name: 'Tape' }));
      expect(swap.statusCode).toBe(400);
      expect(fieldsOf(swap)[0]).toMatchObject({ path: 'uomId', code: 'reference_inactive' });

      const toActive = await patch(admin, tape.id, input('TAPE', { uomId: kg.id, name: 'Tape' }));
      expect(toActive.statusCode, toActive.body).toBe(200);
      expect(itemSchema.parse(toActive.json()).uom.code).toBe('KG');
    });

    it('the reorder level may not use more decimals than the unit allows', async () => {
      const tooFine = await admin.browser.post(
        BASE,
        input('R-NOS', { uomId: nos.id, reorderLevel: '2.5' }),
      );
      expect(tooFine.statusCode).toBe(400);
      expect(fieldsOf(tooFine)).toEqual([
        { path: 'reorderLevel', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
      ]);

      // Trailing zeros carry no value: "2.000" is a whole number.
      const whole = await create(admin, 'R-NOS', { uomId: nos.id, reorderLevel: '2.000' });
      expect(whole.reorderLevel).toBe('2.000');
      const metres = await create(admin, 'R-MTR', { uomId: mtr.id, reorderLevel: '1.25' });

      const third = await patch(
        admin,
        metres.id,
        input('R-MTR', { uomId: mtr.id, reorderLevel: '1.125' }),
      );
      expect(third.statusCode).toBe(400);
      expect(fieldsOf(third)[0]).toEqual({
        path: 'reorderLevel',
        code: 'too_many_decimals',
        message: 'MTR allows at most 2 decimals.',
      });

      // Switching to a coarser unit re-checks the saved reorder level against the new unit.
      const coarser = await patch(
        admin,
        metres.id,
        input('R-MTR', { uomId: nos.id, reorderLevel: '1.25' }),
      );
      expect(coarser.statusCode).toBe(400);
      expect(fieldsOf(coarser)[0]?.message).toBe('NOS allows no decimals.');
    });
  });

  describe('active / inactive', () => {
    it('deactivate hides it from options (unless included) and from the default list', async () => {
      const old = await create(admin, 'OLD-1', { name: 'Old part' });
      const off = await admin.browser.post(`${BASE}/${old.id}/deactivate`);
      expect(itemSchema.parse(off.json()).isActive).toBe(false);
      await admin.browser.post(`${BASE}/${old.id}/deactivate`);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.item.deactivate'), eq(auditLog.entityId, old.id)));
      expect(audits).toHaveLength(1);

      const list = itemListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=OLD-1`)).json(),
      );
      expect(list.items).toEqual([]);
      const inactive = itemListResponseSchema.parse(
        (await admin.browser.get(`${BASE}?q=OLD-1&status=inactive`)).json(),
      );
      expect(inactive.items.map((i) => i.id)).toEqual([old.id]);

      const options = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=OLD-1`)).json(),
      );
      expect(options.items).toEqual([]);
      const withSaved = optionsResponseSchema.parse(
        (await admin.browser.get(`${BASE}/options?q=OLD-1&include=${old.id}`)).json(),
      );
      expect(withSaved.items).toEqual([
        { id: old.id, code: 'OLD-1', name: 'Old part', isActive: false },
      ]);

      const on = await admin.browser.post(`${BASE}/${old.id}/activate`);
      expect(itemSchema.parse(on.json()).isActive).toBe(true);
      const [activated] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.item.activate'), eq(auditLog.entityId, old.id)));
      expect(activated?.changes).toEqual({ isActive: { from: false, to: true } });
    });
  });

  describe('list, options and export', () => {
    let lister: SignedInUser;
    const FG_COUNT = 3;
    const SCRAP_COUNT = 2;

    beforeAll(async () => {
      lister = await signUpAdmin(app, 'Item List Co');
      const unit = await createUnit(lister, 'NOS');
      for (let i = 1; i <= OPTIONS_LIMIT + 5; i += 1) {
        await create(lister, `I${String(i).padStart(3, '0')}`, {
          name: `Raw ${String(i)}`,
          uomId: unit.id,
        });
      }
      for (let i = 1; i <= FG_COUNT; i += 1) {
        await create(lister, `FG-${String(i)}`, {
          name: `Finished ${String(i)}`,
          itemType: 'FG',
          uomId: unit.id,
        });
      }
      for (let i = 1; i <= SCRAP_COUNT; i += 1) {
        await create(lister, `SC-${String(i)}`, {
          name: `zinc scrap ${String(i)}`,
          itemType: 'SCRAP',
          uomId: unit.id,
        });
      }
      const gone = await create(lister, 'FG-GONE', { itemType: 'FG', uomId: unit.id });
      await lister.browser.post(`${BASE}/${gone.id}/deactivate`);
    }, DB_HOOK_TIMEOUT_MS);

    const ACTIVE_TOTAL = OPTIONS_LIMIT + 5 + FG_COUNT + SCRAP_COUNT;

    it('pages with a stable order and a full total', async () => {
      const first = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?pageSize=20&sort=code`)).json(),
      );
      expect(first).toMatchObject({ total: ACTIVE_TOTAL, page: 1, pageSize: 20 });
      expect(first.items).toHaveLength(20);
      expect(first.items[0]?.uom.code).toBe('NOS');
      const seen = new Set<string>();
      for (let page = 1; page <= Math.ceil(first.total / 20); page += 1) {
        const next = itemListResponseSchema.parse(
          (await lister.browser.get(`${BASE}?pageSize=20&page=${String(page)}&sort=code`)).json(),
        );
        for (const item of next.items) seen.add(item.id);
      }
      expect(seen.size).toBe(first.total);
    });

    it('filters by item type and status; the total counts the filtered rows only', async () => {
      const fg = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?itemType=FG`)).json(),
      );
      expect(fg.total).toBe(FG_COUNT);
      expect(fg.items.every((i) => i.itemType === 'FG')).toBe(true);
      const fgAll = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?itemType=FG&status=all`)).json(),
      );
      expect(fgAll.total).toBe(FG_COUNT + 1);
      const fgInactive = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?itemType=FG&status=inactive`)).json(),
      );
      expect(fgInactive.items.map((i) => i.code)).toEqual(['FG-GONE']);
      const scrap = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?itemType=SCRAP&q=zinc`)).json(),
      );
      expect(scrap.total).toBe(SCRAP_COUNT);
    });

    it('rejects an unknown item type, a page size over 200 and an unknown sort column', async () => {
      expect((await lister.browser.get(`${BASE}?itemType=TOOL`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?pageSize=201`)).statusCode).toBe(400);
      expect((await lister.browser.get(`${BASE}?sort=gstRate`)).statusCode).toBe(400);
    });

    it('searches code and name (case-insensitive, wildcards literal) and sorts', async () => {
      const byName = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=FINISHED%202`)).json(),
      );
      expect(byName.items.map((i) => i.code)).toEqual(['FG-2']);
      const literal = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=%25`)).json(),
      );
      expect(literal.total).toBe(0);

      const byType = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?sort=itemType&dir=desc&pageSize=200`)).json(),
      );
      const types = byType.items.map((i) => i.itemType);
      expect(types).toEqual([...types].sort().reverse());

      const byNameDesc = itemListResponseSchema.parse(
        (await lister.browser.get(`${BASE}?q=s&sort=name&dir=desc&pageSize=200`)).json(),
      );
      const names = byNameDesc.items.map((i) => i.name.toLowerCase());
      expect(names).toEqual([...names].sort().reverse());
    });

    it(`options are capped at ${String(OPTIONS_LIMIT)} with truncated`, async () => {
      const all = optionsResponseSchema.parse((await lister.browser.get(`${BASE}/options`)).json());
      expect(all.items).toHaveLength(OPTIONS_LIMIT);
      expect(all.truncated).toBe(true);
      const narrow = optionsResponseSchema.parse(
        (await lister.browser.get(`${BASE}/options?q=FG-1`)).json(),
      );
      expect(narrow).toEqual({
        items: [expect.objectContaining({ code: 'FG-1', name: 'Finished 1', isActive: true })],
        truncated: false,
      });
    });

    it('exports every page of the current filters as Excel, audited', async () => {
      const response = await lister.browser.get(`${BASE}/export?q=I0&sort=code`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="items-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Code',
        'Name',
        'Item type',
        'Sales item',
        'Purchase item',
        'Unit',
        'Second unit',
        'Main units in second unit',
        'HSN code',
        'GST rate',
        'Tax type',
        'Sale price',
        'Purchase price',
        'Reorder level',
        'Maximum stock level',
        'Minimum order quantity',
        'Default supplier',
        'Delivery days from supplier',
        'Default warehouse',
        'Brand',
        'Part number',
        'Size / specification',
        'Material grade',
        'Weight per unit (kg)',
        'Barcode',
        'Description',
        'Status',
      ]);
      expect(rows).toHaveLength(1 + OPTIONS_LIMIT + 5);
      // GST rate, prices and quantities are number cells ('0.00' reads back as 0).
      expect(rows[1]).toEqual([
        'I001',
        'Raw 1',
        'Raw material',
        'Yes',
        'Yes',
        'NOS',
        '',
        '',
        '',
        '18',
        'Taxable',
        '0',
        '0',
        '0',
        '0',
        '0',
        '',
        '0',
        '',
        '',
        '',
        '',
        '',
        '0',
        '',
        '',
        'Active',
      ]);

      const scrap = await lister.browser.get(`${BASE}/export?itemType=SCRAP`);
      expect(await readXlsxRows(scrap.rawPayload)).toHaveLength(1 + SCRAP_COUNT);

      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.item.export'),
            eq(auditLog.companyId, lister.session.company.id),
          ),
        );
      const byRows = audits
        .map((audit) => audit.changes as { rows: number; filters: Record<string, unknown> })
        .sort((a, b) => a.rows - b.rows);
      expect(byRows).toEqual([
        {
          rows: SCRAP_COUNT,
          filters: { q: null, status: 'active', itemType: 'SCRAP', sort: null, dir: 'asc' },
        },
        {
          rows: OPTIONS_LIMIT + 5,
          filters: { q: 'I0', status: 'active', itemType: null, sort: 'code', dir: 'asc' },
        },
      ]);
    });
  });

  describe('next code', () => {
    it('suggests ITEM-0001, then the highest numeric suffix + 1', async () => {
      const owner = await signUpAdmin(app, 'Item Codes Co');
      const unit = await createUnit(owner, 'NOS');
      const suggest = async () => {
        const response = await owner.browser.get(`${BASE}/next-code`);
        expect(response.statusCode, response.body).toBe(200);
        return nextCodeResponseSchema.parse(response.json()).code;
      };
      expect(await suggest()).toBe('ITEM-0001');
      await create(owner, 'ITEM-0041', { uomId: unit.id });
      await create(owner, 'ITEM-12A', { uomId: unit.id });
      await create(owner, 'ITEMX-0099', { uomId: unit.id });
      expect(await suggest()).toBe('ITEM-0042');
    });
  });

  describe('isolation and permissions', () => {
    it('company B cannot see, change or deactivate company A’s item', async () => {
      const a = await create(admin, 'SECRET');
      const b = await signUpAdmin(app, 'Item Intruder Co');
      const bUnit = await createUnit(b, 'NOS');
      expect((await b.browser.get(`${BASE}/${a.id}`)).statusCode).toBe(404);
      const changed = await patch(b, a.id, input('SECRET', { uomId: bUnit.id, name: 'Mine' }));
      expect(changed.statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/deactivate`)).statusCode).toBe(404);
      expect((await b.browser.post(`${BASE}/${a.id}/activate`)).statusCode).toBe(404);
      const options = optionsResponseSchema.parse(
        (await b.browser.get(`${BASE}/options?include=${a.id}`)).json(),
      );
      expect(options.items.map((o) => o.id)).not.toContain(a.id);
      const list = itemListResponseSchema.parse((await b.browser.get(`${BASE}?status=all`)).json());
      expect(list.total).toBe(0);
      const exported = await b.browser.get(`${BASE}/export?status=all`);
      expect(await readXlsxRows(exported.rawPayload)).toHaveLength(1);
      const [row] = await tdb.db.select().from(items).where(eq(items.id, a.id));
      expect(row?.name).toBe('Item SECRET');
    });

    it('a company_id in the body is ignored', async () => {
      const b = await signUpAdmin(app, 'Sneaky Items Co');
      const bUnit = await createUnit(b, 'NOS');
      const response = await b.browser.post(BASE, {
        ...input('SNEAK', { uomId: bUnit.id }),
        companyId: admin.session.company.id,
        company_id: admin.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      const [row] = await tdb.db.select().from(items).where(eq(items.id, response.json<Item>().id));
      expect(row?.companyId).toBe(b.session.company.id);
    });

    it('Staff may view, create and get a code but not edit, deactivate or export; anonymous gets 401', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const created = await create(staff, 'STAFF-1');
      expect((await staff.browser.get(BASE)).statusCode).toBe(200);
      expect((await staff.browser.get(`${BASE}/${created.id}`)).statusCode).toBe(200);
      expect((await staff.browser.get(`${BASE}/next-code`)).statusCode).toBe(200);
      expect((await patch(staff, created.id, input('STAFF-1', { name: 'X' }))).statusCode).toBe(
        403,
      );
      expect((await staff.browser.post(`${BASE}/${created.id}/deactivate`)).statusCode).toBe(403);
      expect((await staff.browser.post(`${BASE}/${created.id}/activate`)).statusCode).toBe(403);
      expect((await staff.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
      expect((await new Browser(app).get(`${BASE}/options`)).statusCode).toBe(401);
    });

    it('a role without masters.item.view gets 403 on the item screens, but the dropdown works', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'Unit Clerk',
        permissions: ['masters.uom.view'],
      });
      expect(role.statusCode, role.body).toBe(201);
      const clerk = await signInWithRole(app, admin, 'Unit Clerk');
      const any = await create(admin, 'VISIBLE');
      expect((await clerk.browser.get(BASE)).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/${any.id}`)).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/next-code`)).statusCode).toBe(403);
      expect((await clerk.browser.post(BASE, input('CLERK-1'))).statusCode).toBe(403);
      const options = await clerk.browser.get(`${BASE}/options?q=VISIBLE`);
      expect(options.statusCode).toBe(200);
      expect(optionsResponseSchema.parse(options.json()).items.map((o) => o.id)).toEqual([any.id]);
    });
  });
});
