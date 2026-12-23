/** Saved templates ⇄ the production form: what is stored, and how a new entry starts from one. */
import type { ProductionTemplate } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  emptyDailyProductionValues,
  templateToNewValues,
  toTemplateInput,
} from './daily-production-form';

const item = (id: string) => ({ id, code: id, name: id, uomCode: 'KG', uomDecimals: 3 });
const line = (id: string, warehouse: ProductionTemplate['fgLines'][number]['warehouse']) => ({
  item: item(id),
  warehouse,
});
const MAIN = { id: 'w1', code: 'WH-0001', name: 'Main' };
const TEMPLATE: ProductionTemplate = {
  id: 't1',
  name: 'Bracket daily',
  fgLines: [line('fg1', null)],
  rmLines: [line('rm1', MAIN), line('rm2', null)],
  scrapLines: [],
};

describe('production templates in the form', () => {
  it('stores each chosen item with its warehouse, without empty rows or quantities', () => {
    const row = (itemId: string, warehouseId: string) => ({
      itemId,
      warehouseId,
      qty: '5',
      binId: 'b1',
    });
    const values = {
      ...emptyDailyProductionValues('2026-12-23', null),
      fgLines: [row('fg1', 'w2')],
      rmLines: [row('rm1', ''), row('', 'w1')],
    };
    expect(toTemplateInput('Bracket daily', values)).toEqual({
      name: 'Bracket daily',
      fgLines: [{ itemId: 'fg1', warehouseId: 'w2' }],
      rmLines: [{ itemId: 'rm1', warehouseId: null }],
      scrapLines: [],
    });
  });

  it('starts an entry with the items, empty quantities and the only warehouse where none was kept', () => {
    expect(templateToNewValues(TEMPLATE, '2026-12-23', 'only')).toEqual({
      ...emptyDailyProductionValues('2026-12-23', 'only'),
      fgLines: [{ itemId: 'fg1', warehouseId: 'only', qty: '', binId: '' }],
      rmLines: [
        { itemId: 'rm1', warehouseId: 'w1', qty: '', binId: '' },
        { itemId: 'rm2', warehouseId: 'only', qty: '', binId: '' },
      ],
    });
  });
});
