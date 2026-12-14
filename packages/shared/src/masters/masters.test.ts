import { describe, expect, it } from 'vitest';
import { gstinSchema, panSchema } from '../core/india.js';
import { ALL_PERMISSIONS, DEFAULT_ROLES, permissionKeySchema } from '../core/permissions.js';
import { listQuerySchema } from '../core/list.js';
import { DOCUMENT_TYPES, documentPrefixesSchema } from './company.js';
import { customerInputSchema } from './parties.js';
import { itemInputSchema } from './item.js';
import { paymentTermInputSchema } from './warehouse-payment-term.js';
import { masterCodeSchema, moneySchema } from './common.js';

const defaultPrefixes = Object.fromEntries(
  Object.entries(DOCUMENT_TYPES).map(([type, def]) => [type, def.defaultPrefix]),
);

describe('document prefixes', () => {
  it('accepts the defaults', () => {
    expect(documentPrefixesSchema.safeParse(defaultPrefixes).success).toBe(true);
  });

  it('rejects a duplicate prefix and names the other document type', () => {
    const result = documentPrefixesSchema.safeParse({ ...defaultPrefixes, salesOrder: 'quo' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('QUO is already used for Quotation.');
  });

  it('rejects a missing type and a prefix that is not 3 letters', () => {
    const missing: Record<string, string> = { ...defaultPrefixes };
    delete missing.payment;
    expect(documentPrefixesSchema.safeParse(missing).success).toBe(false);
    expect(documentPrefixesSchema.safeParse({ ...defaultPrefixes, payment: 'PA1' }).success).toBe(
      false,
    );
  });
});

describe('Indian formats', () => {
  it('normalises GSTIN and PAN, empty becomes null', () => {
    expect(gstinSchema.parse(' 24aaacc1206d1zm ')).toBe('24AAACC1206D1ZM');
    expect(gstinSchema.parse('')).toBeNull();
    expect(gstinSchema.safeParse('24AAACC1206D1Z').success).toBe(false);
    expect(panSchema.parse('aaacc1206d')).toBe('AAACC1206D');
  });
});

describe('masters', () => {
  it('upper-cases codes and rejects spaces', () => {
    expect(masterCodeSchema.parse(' cust-0001 ')).toBe('CUST-0001');
    expect(masterCodeSchema.safeParse('A B').success).toBe(false);
  });

  it('keeps money as a string with up to 2 decimals', () => {
    expect(moneySchema.parse('1234.50')).toBe('1234.50');
    expect(moneySchema.safeParse('1.234').success).toBe(false);
    expect(moneySchema.safeParse('-1').success).toBe(false);
  });

  it('fills item defaults and coerces the GST rate', () => {
    const item = itemInputSchema.parse({
      code: 'item-1',
      name: 'Steel Rod',
      itemType: 'RM',
      uomId: '0b4a4f0e-8f3a-4c1e-9d0a-0f0f0f0f0f0f',
      gstRate: '18',
    });
    expect(item).toMatchObject({ code: 'ITEM-1', gstRate: 18, salePrice: '0', hsnCode: null });
    expect(itemInputSchema.safeParse({ ...item, gstRate: 7 }).success).toBe(false);
  });

  it('defaults a customer shipping address to "same as billing"', () => {
    const customer = customerInputSchema.parse({
      code: 'C1',
      name: 'Shah Traders',
      billing: { stateCode: '24' },
    });
    expect(customer).toMatchObject({
      shippingSameAsBilling: true,
      shipping: null,
      billing: { stateCode: '24', address: null, pincode: null },
      gstin: null,
      paymentTermId: null,
    });
  });
});

describe('permissions', () => {
  it('builds keys from the registry and validates them', () => {
    expect(ALL_PERMISSIONS).toContain('masters.item.import');
    expect(ALL_PERMISSIONS).toContain('masters.company.edit');
    expect(ALL_PERMISSIONS).not.toContain('masters.company.import');
    expect(permissionKeySchema.safeParse('masters.item.fly').success).toBe(false);
  });

  it('gives Staff only view and create on masters, and view on projects', () => {
    const outsideMasters = DEFAULT_ROLES.staff.permissions.filter(
      (key) => !key.startsWith('masters.'),
    );
    expect(outsideMasters).toEqual(['projects.project.view']);
    expect(DEFAULT_ROLES.staff.permissions).not.toContain('masters.item.edit');
  });
});

describe('list query', () => {
  it('defaults to page 1, 50 rows, active only; caps the page size', () => {
    const schema = listQuerySchema(['code', 'name']);
    expect(schema.parse({})).toEqual({ page: 1, pageSize: 50, dir: 'asc', status: 'active' });
    expect(schema.safeParse({ pageSize: '500' }).success).toBe(false);
    expect(schema.safeParse({ sort: 'password' }).success).toBe(false);
  });
});

describe('required numbers are never silently 0', () => {
  const base = {
    code: 'I1',
    name: 'Rod',
    itemType: 'RM',
    uomId: '0b4a4f0e-8f3a-4c1e-9d0a-0f0f0f0f0f0f',
  };

  it('rejects an empty, null or missing GST rate with a clear message', () => {
    for (const gstRate of ['', '  ', null, undefined]) {
      const result = itemInputSchema.safeParse({ ...base, gstRate });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe('Choose a GST rate.');
    }
    expect(itemInputSchema.parse({ ...base, gstRate: '0' }).gstRate).toBe(0);
  });

  it('rejects empty payment-term days and decimals', () => {
    expect(
      paymentTermInputSchema.safeParse({ name: 'Net', days: '' }).error?.issues[0]?.message,
    ).toBe('Enter the number of days.');
    expect(paymentTermInputSchema.safeParse({ name: 'Net', days: '1.5' }).success).toBe(false);
    expect(paymentTermInputSchema.parse({ name: 'Net', days: ' 30 ' }).days).toBe(30);
  });

  it('names the missing document type', () => {
    const rest: Record<string, string> = { ...defaultPrefixes };
    delete rest.payment;
    const result = documentPrefixesSchema.safeParse(rest);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['payment'],
      message: 'Enter a prefix.',
    });
  });
});
