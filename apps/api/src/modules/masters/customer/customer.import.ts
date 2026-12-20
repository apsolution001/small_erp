/**
 * Excel import of customers (`masters.customer.import`). Each row becomes the body the create API
 * takes and is checked with `customerInputSchema` plus the service's cross-field rules
 * (`customerRuleIssues`: GSTIN ↔ billing state, shipping address). The payment term is referred
 * to by NAME and must be an active term of the session's company. Codes must be new in the
 * company and appear once in the file. A filled "Contact person" becomes the customer's PRIMARY
 * contact person (with the row's mobile and email), in the same transaction (`party-import.ts`).
 */
import { customerInputSchema } from '@erp/shared';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import { batches } from '../../../core/import/batches.js';
import { columnMap } from '../../../core/import/company-lookups.js';
import type { Importer, RowIssue } from '../../../core/import/importer.js';
import { validateMasterRows } from '../../../core/import/master-rows.js';
import {
  parseYesNo,
  rowIssuesFromFields,
  rowIssuesFromZod,
} from '../../../core/import/row-checks.js';
import { customers } from '../../../db/schema/index.js';
import {
  CONTACT_PERSON_COLUMNS,
  contactPersonsCell,
  insertPrimaryPersons,
  loadPaymentTerms,
  PARTY_COLUMNS,
  PAYMENT_TERM_COLUMN,
  paymentTermIdOf,
  stateCodeOf,
  primaryPersonOf,
  stateColumn,
  type PartyKey,
  type PreparedParty,
} from '../party-import.js';
import type { CustomerValues } from './customer.repo.js';
import { customerRuleIssues, toValues } from './customer.service.js';

type Key =
  | PartyKey
  | 'billingAddress'
  | 'billingCity'
  | 'billingState'
  | 'billingPincode'
  | 'shippingSameAsBilling'
  | 'shippingAddress'
  | 'shippingCity'
  | 'shippingState'
  | 'shippingPincode'
  | 'paymentTerm';

function addressColumns(
  prefix: 'billing' | 'shipping',
  label: string,
  stateRequired: boolean,
): SheetColumn<Key>[] {
  return [
    {
      key: `${prefix}Address`,
      header: `${label} address`,
      required: false,
      format: 'text',
      width: 36,
      hint: 'Optional, up to 250 characters.',
      example: 'Shop 4, Station Road',
    },
    {
      key: `${prefix}City`,
      header: `${label} city`,
      required: false,
      format: 'text',
      hint: 'Optional, up to 80 characters.',
      example: 'Pune',
    },
    stateColumn(`${prefix}State`, `${label} state`, stateRequired),
    {
      key: `${prefix}Pincode`,
      header: `${label} pincode`,
      required: false,
      format: 'text',
      hint: 'Optional. 6 digits, not starting with 0.',
      example: '411001',
    },
  ];
}

const COLUMNS: readonly SheetColumn<Key>[] = [
  ...PARTY_COLUMNS,
  ...addressColumns('billing', 'Billing', true),
  {
    key: 'shippingSameAsBilling',
    header: 'Shipping same as billing',
    required: false,
    format: 'text',
    list: ['Yes', 'No'],
    width: 24,
    hint: 'Yes (or blank): goods ship to the billing address and the shipping columns are ignored. No: fill the shipping columns.',
    example: 'Yes',
  },
  ...addressColumns('shipping', 'Shipping', false),
  PAYMENT_TERM_COLUMN,
];

const columnOf = columnMap({
  ...CONTACT_PERSON_COLUMNS,
  code: 'code',
  name: 'name',
  mobile: 'mobile',
  email: 'email',
  gstin: 'gstin',
  paymentTermId: 'paymentTerm',
  'billing.address': 'billingAddress',
  'billing.city': 'billingCity',
  'billing.stateCode': 'billingState',
  'billing.pincode': 'billingPincode',
  shippingSameAsBilling: 'shippingSameAsBilling',
  shipping: 'shippingState',
  'shipping.address': 'shippingAddress',
  'shipping.city': 'shippingCity',
  'shipping.stateCode': 'shippingState',
  'shipping.pincode': 'shippingPincode',
});

/** The create API's body from a row (state cells read as names or codes). */
function customerBody(
  v: Readonly<Record<Key, string>>,
  paymentTermId: string | null,
  same: boolean | null,
) {
  return {
    code: v.code,
    name: v.name,
    contactPersons: contactPersonsCell(v),
    mobile: v.mobile,
    email: v.email,
    gstin: v.gstin,
    paymentTermId,
    billing: {
      address: v.billingAddress,
      city: v.billingCity,
      stateCode: stateCodeOf(v.billingState),
      pincode: v.billingPincode,
    },
    shippingSameAsBilling: same ?? true,
    shipping:
      same === false
        ? {
            address: v.shippingAddress,
            city: v.shippingCity,
            stateCode: stateCodeOf(v.shippingState),
            pincode: v.shippingPincode,
          }
        : null,
  };
}

export const customerImporter: Importer<Key, PreparedParty<CustomerValues>> = {
  target: 'customer',
  sheetName: 'Customers',
  columns: COLUMNS,
  rules: [
    'The payment term is typed by its name and must already exist (active) in Masters → Payment terms.',
  ],
  entityType: 'customer',

  validate: (t, rows) =>
    validateMasterRows(t, rows, {
      lookup: { table: customers, companyId: customers.companyId, key: customers.code },
      keyColumn: 'code',
      what: 'Code',
      label: 'customers',
      keyOf: (party) => party.values.code,
      prepare: async (tx, all) => {
        const terms = await loadPaymentTerms(tx, all);
        return ({ rowNumber, values: v }, issues) => {
          const rowIssues: RowIssue[] = [];
          const paymentTermId = paymentTermIdOf(terms, rowNumber, v.paymentTerm, rowIssues);
          const same = parseYesNo(v.shippingSameAsBilling, true);
          if (same === null) {
            rowIssues.push({
              row: rowNumber,
              column: 'shippingSameAsBilling',
              message: 'Use Yes or No.',
            });
          }
          const parsed = customerInputSchema.safeParse(customerBody(v, paymentTermId, same));
          if (!parsed.success) {
            rowIssues.push(...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
          } else {
            const rules = customerRuleIssues(parsed.data);
            rowIssues.push(...rowIssuesFromFields(rowNumber, rules, columnOf));
          }
          if (rowIssues.length > 0 || !parsed.success) {
            issues.push(...rowIssues);
            return null;
          }
          return {
            values: toValues(parsed.data),
            person: primaryPersonOf(parsed.data.contactPersons),
          };
        };
      },
    }),

  async write(t, prepared, { scope }) {
    const ids = new Map<string, string>();
    for (const batch of batches(prepared)) {
      const inserted = await t.tx
        .insert(customers)
        .values(
          batch.map(({ values }) => ({
            ...values,
            companyId: t.companyId,
            createdBy: scope.userId,
            updatedBy: scope.userId,
          })),
        )
        .returning({ id: customers.id, code: customers.code });
      for (const row of inserted) ids.set(row.code, row.id);
    }
    await insertPrimaryPersons(t, 'CUSTOMER', prepared, ids, scope.userId);
    const records = prepared.map((party) => party.values.code);
    return { imported: prepared.length, records, documents: [] };
  },
};
