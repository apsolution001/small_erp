/**
 * Excel import of suppliers (`masters.supplier.import`). Each row becomes the body the create API
 * takes and is checked with `supplierInputSchema` plus the service's GSTIN ↔ state rule
 * (`assertGstinMatchesState`). The payment term is referred to by NAME and must be an active term
 * of the session's company. Codes must be new in the company and appear once in the file. A filled
 * "Contact person" becomes the supplier's PRIMARY contact person (with the row's mobile and
 * email), in the same transaction (`party-import.ts`).
 */
import { supplierInputSchema } from '@erp/shared';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import { batches } from '../../../core/import/batches.js';
import { columnMap } from '../../../core/import/company-lookups.js';
import type { Importer, RowIssue } from '../../../core/import/importer.js';
import { validateMasterRows } from '../../../core/import/master-rows.js';
import {
  fieldIssuesOf,
  rowIssuesFromFields,
  rowIssuesFromZod,
} from '../../../core/import/row-checks.js';
import { suppliers } from '../../../db/schema/index.js';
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
import type { SupplierValues } from './supplier.repo.js';
import { assertGstinMatchesState, toSupplierValues } from './supplier.service.js';

type Key = PartyKey | 'address' | 'city' | 'state' | 'pincode' | 'paymentTerm';

const COLUMNS: readonly SheetColumn<Key>[] = [
  ...PARTY_COLUMNS.map((column) =>
    column.key === 'code' ? { ...column, example: 'SUP-0001' } : column,
  ),
  {
    key: 'address',
    header: 'Address',
    required: false,
    format: 'text',
    width: 36,
    hint: 'Optional, up to 250 characters.',
    example: 'Gala 7, Industrial Estate',
  },
  {
    key: 'city',
    header: 'City',
    required: false,
    format: 'text',
    hint: 'Optional, up to 80 characters.',
    example: 'Nashik',
  },
  stateColumn('state', 'State', true),
  {
    key: 'pincode',
    header: 'Pincode',
    required: false,
    format: 'text',
    hint: 'Optional. 6 digits, not starting with 0.',
    example: '422010',
  },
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
  'address.address': 'address',
  'address.city': 'city',
  'address.stateCode': 'state',
  'address.pincode': 'pincode',
});

export const supplierImporter: Importer<Key, PreparedParty<SupplierValues>> = {
  target: 'supplier',
  sheetName: 'Suppliers',
  columns: COLUMNS,
  rules: [
    'The payment term is typed by its name and must already exist (active) in Masters → Payment terms.',
  ],
  entityType: 'supplier',

  validate: (t, rows) =>
    validateMasterRows(t, rows, {
      lookup: { table: suppliers, companyId: suppliers.companyId, key: suppliers.code },
      keyColumn: 'code',
      what: 'Code',
      label: 'suppliers',
      keyOf: (party) => party.values.code,
      prepare: async (tx, all) => {
        const terms = await loadPaymentTerms(tx, all);
        return ({ rowNumber, values: v }, issues) => {
          const rowIssues: RowIssue[] = [];
          const paymentTermId = paymentTermIdOf(terms, rowNumber, v.paymentTerm, rowIssues);
          const parsed = supplierInputSchema.safeParse({
            code: v.code,
            name: v.name,
            contactPersons: contactPersonsCell(v),
            mobile: v.mobile,
            email: v.email,
            gstin: v.gstin,
            paymentTermId,
            address: {
              address: v.address,
              city: v.city,
              stateCode: stateCodeOf(v.state),
              pincode: v.pincode,
            },
          });
          if (!parsed.success) {
            issues.push(...rowIssues, ...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
            return null;
          }
          const values = toSupplierValues(parsed.data);
          const rules = fieldIssuesOf(() => {
            assertGstinMatchesState(values);
          });
          rowIssues.push(...rowIssuesFromFields(rowNumber, rules, columnOf));
          if (rowIssues.length > 0) {
            issues.push(...rowIssues);
            return null;
          }
          return { values, person: primaryPersonOf(parsed.data.contactPersons) };
        };
      },
    }),

  async write(t, prepared, { scope }) {
    const ids = new Map<string, string>();
    for (const batch of batches(prepared)) {
      const inserted = await t.tx
        .insert(suppliers)
        .values(
          batch.map(({ values }) => ({
            ...values,
            companyId: t.companyId,
            createdBy: scope.userId,
            updatedBy: scope.userId,
          })),
        )
        .returning({ id: suppliers.id, code: suppliers.code });
      for (const row of inserted) ids.set(row.code, row.id);
    }
    await insertPrimaryPersons(t, 'SUPPLIER', prepared, ids, scope.userId);
    const records = prepared.map((party) => party.values.code);
    return { imported: prepared.length, records, documents: [] };
  },
};
