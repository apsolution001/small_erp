/**
 * Items for the web tests: one with every optional field filled in, one with none. Test-only:
 * imported by `*.test.ts(x)` files, never by the app.
 */
import type { Item } from '@erp/shared';

export const KG = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'KG',
  name: 'Kilogram',
  decimals: 3,
};

export const PLAIN_ITEM: Item = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  itemType: 'RM',
  isSales: true,
  isPurchase: true,
  uom: KG,
  hsnCode: null,
  gstRate: 18,
  salePrice: '150.00',
  purchasePrice: '100.00',
  reorderLevel: '0.000',
  maxStockLevel: '0.000',
  description: null,
  taxType: 'TAXABLE',
  defaultSupplier: null,
  minOrderQty: '0.000',
  leadTimeDays: 0,
  defaultWarehouse: null,
  brand: null,
  partNumber: null,
  size: null,
  materialGrade: null,
  weightPerUnit: '0.000',
  barcode: null,
  secondUom: null,
  secondUomFactor: null,
  photoUpdatedAt: null,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

export const FULL_ITEM: Item = {
  ...PLAIN_ITEM,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  code: 'ITEM-0002',
  name: 'Steel plate',
  hsnCode: '7208',
  reorderLevel: '20.000',
  defaultSupplier: {
    id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
    code: 'SUP-0001',
    name: 'Steel Traders',
  },
  minOrderQty: '50.000',
  defaultWarehouse: {
    id: '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c',
    code: 'WH-0001',
    name: 'Main Store',
  },
  brand: 'Tata',
  partNumber: 'PL-10',
  barcode: '8901234567894',
  photoUpdatedAt: '2026-12-10T09:30:00.000Z',
};
