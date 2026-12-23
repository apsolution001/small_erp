/** Item form values ⇄ API body: emptied amounts, no supplier or warehouse, a saved item. */
import { itemInputSchema } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { BOX, NAIL_ITEM } from '@/components/document/line-unit-test-data';
import { emptyItemValues, toItemFormValues, toItemInput } from './item-form-values';
import { FULL_ITEM, KG, PLAIN_ITEM } from './item-test-data';

const AMOUNTS = ['salePrice', 'purchasePrice', 'reorderLevel', 'minOrderQty'] as const;

/** What reaches the API: `undefined` is dropped by JSON. */
const sentBody = (values: Parameters<typeof toItemInput>[0]): unknown =>
  JSON.parse(JSON.stringify(toItemInput(values)));

describe('toItemInput', () => {
  const values = {
    ...emptyItemValues('ITEM-9'),
    name: 'Washer',
    itemType: 'FG',
    isSales: true,
    uomId: KG.id,
    gstRate: '18',
  };

  it.each(AMOUNTS)('an emptied %s is left out, so the backend saves 0', (field) => {
    for (const empty of ['', '   ']) {
      const body = sentBody({ ...values, [field]: empty });
      expect(body).not.toHaveProperty(field);
      expect(itemInputSchema.parse(body)[field]).toBe('0');
    }
  });

  it('sends a typed amount as text, unchanged, for the backend to judge', () => {
    expect(sentBody({ ...values, minOrderQty: '12.5', salePrice: 'abc' })).toMatchObject({
      minOrderQty: '12.5',
      salePrice: 'abc',
    });
  });

  it('sends null for no supplier or warehouse, so a saved one is cleared', () => {
    expect(sentBody(values)).toMatchObject({ defaultSupplierId: null, defaultWarehouseId: null });
  });
});

describe('toItemFormValues', () => {
  it('fills the form from a saved item; sent back unchanged it is the same item', () => {
    const values = toItemFormValues(FULL_ITEM);
    expect(values).toMatchObject({
      taxType: 'TAXABLE',
      gstRate: '18',
      defaultSupplierId: FULL_ITEM.defaultSupplier?.id,
      defaultWarehouseId: FULL_ITEM.defaultWarehouse?.id,
      minOrderQty: '50.000',
      brand: 'Tata',
      partNumber: 'PL-10',
      barcode: '8901234567894',
    });
    expect(itemInputSchema.parse(sentBody(values))).toMatchObject({
      code: FULL_ITEM.code,
      gstRate: 18,
      defaultSupplierId: FULL_ITEM.defaultSupplier?.id,
      defaultWarehouseId: FULL_ITEM.defaultWarehouse?.id,
      barcode: '8901234567894',
    });
  });

  it('keeps an item that is not for sale; a new item is for sale', () => {
    const values = toItemFormValues({ ...PLAIN_ITEM, isSales: false });
    expect(itemInputSchema.parse(sentBody(values)).isSales).toBe(false);
    expect(emptyItemValues('ITEM-1').isSales).toBe(true);
  });

  it('shows nothing for empty fields', () => {
    expect(toItemFormValues(PLAIN_ITEM)).toMatchObject({
      hsnCode: '',
      defaultSupplierId: '',
      defaultWarehouseId: '',
      brand: '',
      partNumber: '',
      barcode: '',
    });
  });
});

describe('second unit', () => {
  const values = toItemFormValues(NAIL_ITEM);

  it('fills the form with the unit and its size without trailing zeros', () => {
    expect(values).toMatchObject({ secondUomId: BOX.id, secondUomFactor: '12' });
    const halves = toItemFormValues({ ...NAIL_ITEM, secondUomFactor: '12.500' });
    expect(halves.secondUomFactor).toBe('12.5');
    expect(toItemFormValues(PLAIN_ITEM)).toMatchObject({ secondUomId: '', secondUomFactor: '' });
  });

  it('is sent with every save, so an unchanged item keeps it', () => {
    expect(sentBody(values)).toMatchObject({ secondUomId: BOX.id, secondUomFactor: '12' });
    expect(sentBody(toItemFormValues(PLAIN_ITEM))).toMatchObject({
      secondUomId: null,
      secondUomFactor: null,
    });
  });

  it('sends null for an emptied size, and any other text unchanged, for the backend to judge', () => {
    for (const empty of ['', '  ']) {
      const body = sentBody({ ...values, secondUomFactor: empty });
      expect(body).toMatchObject({ secondUomId: BOX.id, secondUomFactor: null });
    }
    expect(sentBody({ ...values, secondUomFactor: 'abc' })).toMatchObject({
      secondUomFactor: 'abc',
    });
  });
});
