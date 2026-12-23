/**
 * Masters (README: Company, Customer, Supplier, Item, UOM, Warehouse, Payment Terms).
 *
 * The UOM table is the reference every master copies:
 * - `company_id` NOT NULL + index, RLS policy in a migration (multi-tenant-rules skill);
 * - the code is unique per company regardless of case (`lower(code)` unique index; the shared
 *   schema also upper-cases it);
 * - every searched column has a trigram GIN index (list search uses ILIKE '%q%');
 * - `is_active`: inactive = "do not use for new work"; never deleted once used;
 * - `created_by` / `updated_by` point to the user; the full history is in `audit_log`.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';

export const uoms = pgTable(
  'uoms',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    decimals: smallint('decimals').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    index('uoms_company_id_idx').on(t.companyId),
    uniqueIndex('uoms_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('uoms_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('uoms_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    check('uoms_decimals_ck', sql`${t.decimals} between 0 and 3`),
  ],
);

/** Shared columns of every master table: tenant, active flag, timestamps, who created/changed. */
function masterColumns() {
  return {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    isActive: boolean('is_active').notNull().default(true),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  };
}

/**
 * Opening balance of a party (Accounts, 2026-12-11): what was outstanding when the company started
 * using the app (customer owes us / we owe the supplier). Never negative; dated when above 0.
 */
function openingBalanceColumns() {
  return {
    openingBalance: numeric('opening_balance', { precision: 15, scale: 2 }).notNull().default('0'),
    openingBalanceDate: date('opening_balance_date'),
  };
}

function openingBalanceCheck(
  table: string,
  t: { openingBalance: unknown; openingBalanceDate: unknown },
) {
  return check(
    `${table}_opening_balance_ck`,
    sql`${t.openingBalance} >= 0 and (${t.openingBalance} = 0 or ${t.openingBalanceDate} is not null)`,
  );
}

/** Working shifts, chosen on a Daily Production Entry. Times are `HH:MM` text, information only. */
export const shifts = pgTable(
  'shifts',
  {
    ...masterColumns(),
    name: text('name').notNull(),
    startTime: text('start_time'),
    endTime: text('end_time'),
  },
  (t) => [
    index('shifts_company_id_idx').on(t.companyId),
    uniqueIndex('shifts_company_name_uq').on(t.companyId, sql`lower(${t.name})`),
    index('shifts_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    check(
      'shifts_times_ck',
      sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

/** Payment terms ("Net 30" = 30 days). No code; the name is unique per company. */
export const paymentTerms = pgTable(
  'payment_terms',
  {
    ...masterColumns(),
    name: text('name').notNull(),
    days: smallint('days').notNull(),
  },
  (t) => [
    index('payment_terms_company_id_idx').on(t.companyId),
    uniqueIndex('payment_terms_company_name_uq').on(t.companyId, sql`lower(${t.name})`),
    index('payment_terms_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    check('payment_terms_days_ck', sql`${t.days} between 0 and 365`),
  ],
);

/**
 * Stock locations. Auto code `WH-0001`, editable. `uses_bins` (off by default): stock of the
 * warehouse is kept per bin, and every stock line in it must name one of its bins.
 */
export const warehouses = pgTable(
  'warehouses',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    usesBins: boolean('uses_bins').notNull().default(false),
  },
  (t) => [
    index('warehouses_company_id_idx').on(t.companyId),
    uniqueIndex('warehouses_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('warehouses_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('warehouses_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
  ],
);

/**
 * Bins (storage locations inside a warehouse that uses bins; ERP standard, one level). The code
 * carries the place (`A-01-03` = aisle A, rack 01, shelf 03) and is unique within its warehouse
 * in any case. `(id, warehouse_id)` is unique so stock rows can point at a bin AND its warehouse
 * with one foreign key (a bin of another warehouse is impossible there).
 */
export const bins = pgTable(
  'bins',
  {
    ...masterColumns(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
  },
  (t) => [
    index('bins_company_id_idx').on(t.companyId),
    index('bins_warehouse_id_idx').on(t.warehouseId),
    uniqueIndex('bins_company_warehouse_code_uq').on(
      t.companyId,
      t.warehouseId,
      sql`lower(${t.code})`,
    ),
    unique('bins_id_warehouse_uq').on(t.id, t.warehouseId),
    index('bins_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('bins_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
  ],
);

/** Customers. Auto code `CUST-0001`. Billing address + shipping address or "same as billing". */
export const customers = pgTable(
  'customers',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    mobile: text('mobile'),
    email: text('email'),
    gstin: text('gstin'),
    billingAddress: text('billing_address'),
    billingCity: text('billing_city'),
    billingStateCode: text('billing_state_code').notNull(),
    billingPincode: text('billing_pincode'),
    shippingSameAsBilling: boolean('shipping_same_as_billing').notNull().default(true),
    shippingAddress: text('shipping_address'),
    shippingCity: text('shipping_city'),
    shippingStateCode: text('shipping_state_code'),
    shippingPincode: text('shipping_pincode'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
    ...openingBalanceColumns(),
  },
  (t) => [
    index('customers_company_id_idx').on(t.companyId),
    uniqueIndex('customers_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('customers_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('customers_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('customers_billing_city_trgm_idx').using('gin', t.billingCity.op('gin_trgm_ops')),
    index('customers_payment_term_id_idx').on(t.paymentTermId),
    check(
      'customers_shipping_ck',
      sql`${t.shippingSameAsBilling} or ${t.shippingStateCode} is not null`,
    ),
    openingBalanceCheck('customers', t),
  ],
);

/** Suppliers. Auto code `SUPP-0001`. One address. */
export const suppliers = pgTable(
  'suppliers',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    mobile: text('mobile'),
    email: text('email'),
    gstin: text('gstin'),
    address: text('address'),
    city: text('city'),
    stateCode: text('state_code').notNull(),
    pincode: text('pincode'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
    /** TDS % deducted on payments to this supplier (on the bills' taxable value); 0 = none. */
    tdsPct: numeric('tds_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    ...openingBalanceColumns(),
  },
  (t) => [
    index('suppliers_company_id_idx').on(t.companyId),
    uniqueIndex('suppliers_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('suppliers_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('suppliers_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('suppliers_city_trgm_idx').using('gin', t.city.op('gin_trgm_ops')),
    index('suppliers_payment_term_id_idx').on(t.paymentTermId),
    check('suppliers_tds_pct_ck', sql`${t.tdsPct} between 0 and 100`),
    openingBalanceCheck('suppliers', t),
  ],
);

/**
 * Items. Auto code `ITEM-0001`. Type is the fixed list RM / FG / SCRAP; HSN, GST rate, UOM and
 * prices live here. Money numeric(15,2), quantity numeric(15,3).
 */
export const items = pgTable(
  'items',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    itemType: text('item_type').notNull(),
    /** Can be chosen on a sales order. */
    isSales: boolean('is_sales').notNull().default(true),
    /** Can be chosen on a purchase order. */
    isPurchase: boolean('is_purchase').notNull().default(true),
    uomId: uuid('uom_id')
      .notNull()
      .references(() => uoms.id),
    hsnCode: text('hsn_code'),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull(),
    salePrice: numeric('sale_price', { precision: 15, scale: 2 }).notNull().default('0'),
    purchasePrice: numeric('purchase_price', { precision: 15, scale: 2 }).notNull().default('0'),
    reorderLevel: numeric('reorder_level', { precision: 15, scale: 3 }).notNull().default('0'),
    /** In the main unit; 0 = none. */
    maxStockLevel: numeric('max_stock_level', { precision: 15, scale: 3 }).notNull().default('0'),
    description: text('description'),
    taxType: text('tax_type').notNull().default('TAXABLE'),
    defaultSupplierId: uuid('default_supplier_id').references(() => suppliers.id),
    minOrderQty: numeric('min_order_qty', { precision: 15, scale: 3 }).notNull().default('0'),
    /** Days the supplier usually needs to deliver; 0 = not set. */
    leadTimeDays: smallint('lead_time_days').notNull().default(0),
    defaultWarehouseId: uuid('default_warehouse_id').references(() => warehouses.id),
    brand: text('brand'),
    partNumber: text('part_number'),
    size: text('size'),
    materialGrade: text('material_grade'),
    /** Kilograms of one main unit, for information only; 0 = not set. */
    weightPerUnit: numeric('weight_per_unit', { precision: 15, scale: 3 }).notNull().default('0'),
    barcode: text('barcode'),
    /** Optional unit the item is also bought or sold in; one of it holds `second_uom_factor` main units. */
    secondUomId: uuid('second_uom_id').references(() => uoms.id),
    secondUomFactor: numeric('second_uom_factor', { precision: 15, scale: 3 }),
    // Photo file on our server disk (FILE_STORAGE_DIR/<companyId>/<photoFileName>); null = none.
    photoFileName: text('photo_file_name'),
    photoUpdatedAt: timestamp('photo_updated_at', { withTimezone: true }),
  },
  (t) => [
    index('items_company_id_idx').on(t.companyId),
    uniqueIndex('items_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('items_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('items_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('items_brand_trgm_idx').using('gin', t.brand.op('gin_trgm_ops')),
    index('items_part_number_trgm_idx').using('gin', t.partNumber.op('gin_trgm_ops')),
    index('items_barcode_trgm_idx').using('gin', t.barcode.op('gin_trgm_ops')),
    index('items_uom_id_idx').on(t.uomId),
    index('items_second_uom_id_idx').on(t.secondUomId),
    index('items_default_supplier_idx').on(t.defaultSupplierId),
    index('items_default_warehouse_idx').on(t.defaultWarehouseId),
    uniqueIndex('items_company_barcode_uq')
      .on(t.companyId, sql`lower(${t.barcode})`)
      .where(sql`${t.barcode} is not null`),
    index('items_company_type_idx').on(t.companyId, t.itemType),
    check('items_item_type_ck', sql`${t.itemType} in ('RM', 'FG', 'SCRAP')`),
    check('items_gst_rate_ck', sql`${t.gstRate} in (0, 5, 12, 18, 28, 40)`),
    check('items_tax_type_ck', sql`${t.taxType} in ('TAXABLE', 'NIL_RATED', 'EXEMPT', 'NON_GST')`),
    check('items_tax_type_rate_ck', sql`${t.taxType} = 'TAXABLE' or ${t.gstRate} = 0`),
    check('items_min_order_qty_ck', sql`${t.minOrderQty} >= 0`),
    // At least the reorder level, unless there is no maximum (0).
    check(
      'items_max_stock_level_ck',
      sql`${t.maxStockLevel} = 0 or (${t.maxStockLevel} > 0 and ${t.maxStockLevel} >= ${t.reorderLevel})`,
    ),
    check('items_weight_per_unit_ck', sql`${t.weightPerUnit} >= 0`),
    check('items_lead_time_days_ck', sql`${t.leadTimeDays} between 0 and 365`),
    check(
      'items_second_uom_ck',
      sql`(${t.secondUomId} is null and ${t.secondUomFactor} is null) or (${t.secondUomId} is not null and ${t.secondUomFactor} is not null and ${t.secondUomFactor} > 0 and ${t.secondUomId} <> ${t.uomId})`,
    ),
    check(
      'items_amounts_ck',
      sql`${t.salePrice} >= 0 and ${t.purchasePrice} >= 0 and ${t.reorderLevel} >= 0`,
    ),
  ],
);

/**
 * Document number prefixes per company and document type (`PPP-MMYY-NNNN`, document-numbering
 * skill). Defaults are created at sign-up; no two types in a company share a prefix.
 */
export const documentPrefixes = pgTable(
  'document_prefixes',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentType: text('document_type').notNull(),
    prefix: text('prefix').notNull(),
    ...auditTimestamps(),
    updatedBy: uuid('updated_by').references(() => user.id),
  },
  (t) => [
    uniqueIndex('document_prefixes_company_type_uq').on(t.companyId, t.documentType),
    uniqueIndex('document_prefixes_company_prefix_uq').on(t.companyId, t.prefix),
    check('document_prefixes_prefix_ck', sql`${t.prefix} ~ '^[A-Z]{3}$'`),
  ],
);
