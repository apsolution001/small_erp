/**
 * Excel import of payment terms (`masters.paymentTerm.import`). Each row is checked with
 * `paymentTermInputSchema`; payment terms have no code, so the NAME must be new in the company
 * (any case, like the `payment_terms_company_name_uq` index) and appear once in the file.
 */
import { paymentTermInputSchema } from '@erp/shared';
import type { SheetColumn } from '../../../core/excel/sheet-columns.js';
import { batches } from '../../../core/import/batches.js';
import { columnMap } from '../../../core/import/company-lookups.js';
import type { Importer } from '../../../core/import/importer.js';
import { validateMasterRows } from '../../../core/import/master-rows.js';
import { rowIssuesFromZod } from '../../../core/import/row-checks.js';
import { paymentTerms } from '../../../db/schema/index.js';
import type { PaymentTermValues } from './payment-term.repo.js';

type Key = 'name' | 'days';

const COLUMNS: readonly SheetColumn<Key>[] = [
  {
    key: 'name',
    header: 'Name',
    required: true,
    format: 'text',
    width: 28,
    hint: 'Name of the term, up to 60 characters. Customers and suppliers refer to it by this name.',
    example: 'Net 30',
  },
  {
    key: 'days',
    header: 'Days',
    required: true,
    format: 'general',
    hint: 'Days allowed for payment: a whole number from 0 to 365.',
    example: '30',
  },
];

const columnOf = columnMap({ name: 'name', days: 'days' });

export const paymentTermImporter: Importer<Key, PaymentTermValues> = {
  target: 'paymentTerm',
  sheetName: 'Payment terms',
  columns: COLUMNS,
  rules: ['Names are compared in any case: "Net 30" and "NET 30" are the same term.'],
  entityType: 'paymentTerm',

  validate: (t, rows) =>
    validateMasterRows(t, rows, {
      lookup: { table: paymentTerms, companyId: paymentTerms.companyId, key: paymentTerms.name },
      keyColumn: 'name',
      what: 'Name',
      label: 'payment terms',
      keyOf: (values) => values.name,
      prepare: () =>
        Promise.resolve(({ rowNumber, values }, issues) => {
          const parsed = paymentTermInputSchema.safeParse(values);
          if (parsed.success) return parsed.data;
          issues.push(...rowIssuesFromZod(rowNumber, parsed.error, columnOf));
          return null;
        }),
    }),

  async write(t, prepared, { scope }) {
    for (const batch of batches(prepared)) {
      await t.tx.insert(paymentTerms).values(
        batch.map((values) => ({
          ...values,
          companyId: t.companyId,
          createdBy: scope.userId,
          updatedBy: scope.userId,
        })),
      );
    }
    return { imported: prepared.length, records: prepared.map((v) => v.name), documents: [] };
  },
};
