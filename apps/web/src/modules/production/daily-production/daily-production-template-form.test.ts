/** Saved templates ⇄ the production form: what is stored, and how a new entry starts from one. */
import type { ProductionTemplate } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  emptyDailyProductionValues,
  templateToNewValues,
  toTemplateInput,
} from './daily-production-form';

const item = (id: string) => ({ id, code: id, name: id, uomCode: 'KG', uomDecimals: 3 });
const TEMPLATE: ProductionTemplate = {
  id: 't1',
  name: 'Bracket daily',
  rmWarehouse: { id: 'w1', code: 'WH-0001', name: 'Main' },
  fgWarehouse: null,
  fgLines: [item('fg1')],
  rmLines: [item('rm1'), item('rm2')],
  scrapLines: [],
};

describe('production templates in the form', () => {
  it('stores each chosen item once, without empty rows, quantities or an empty warehouse', () => {
    const line = (itemId: string) => ({ itemId, qty: '5', binId: 'b1' });
    const values = {
      ...emptyDailyProductionValues('2026-12-23', null),
      fgWarehouseId: 'w2',
      fgLines: [line('fg1'), line('fg1')],
      rmLines: [line('rm1'), line('')],
    };
    expect(toTemplateInput('Bracket daily', values)).toEqual({
      name: 'Bracket daily',
      rmWarehouseId: null,
      fgWarehouseId: 'w2',
      fgLines: ['fg1'],
      rmLines: ['rm1'],
      scrapLines: [],
    });
  });

  it('starts an entry with the items, empty quantities and the only warehouse where none was kept', () => {
    expect(templateToNewValues(TEMPLATE, '2026-12-23', 'only')).toEqual({
      ...emptyDailyProductionValues('2026-12-23', 'only'),
      rmWarehouseId: 'w1',
      fgLines: [{ itemId: 'fg1', qty: '', binId: '' }],
      rmLines: [
        { itemId: 'rm1', qty: '', binId: '' },
        { itemId: 'rm2', qty: '', binId: '' },
      ],
    });
  });
});
