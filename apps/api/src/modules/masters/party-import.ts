/**
 * What the customer and supplier imports share (their nearest common parent): the contact
 * columns, the state cell (a fixed backend list) and the payment term referred to by NAME in the
 * session's company.
 */
import { INDIAN_STATES } from '@erp/shared';
import type { SheetColumn } from '../../core/excel/sheet-columns.js';
import type { SheetRow } from '../../core/excel/sheet-reader.js';
import { companyRefs, resolveRef, type CompanyRef } from '../../core/import/company-lookups.js';
import type { RowIssue } from '../../core/import/importer.js';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import { paymentTerms } from '../../db/schema/index.js';

export type PartyKey = 'code' | 'name' | 'contactPerson' | 'mobile' | 'email' | 'gstin';

/** State names offered in the dropdown, in GST state-code order. */
export const STATE_NAMES: readonly string[] = Object.values(INDIAN_STATES);

const STATE_BY_TEXT = new Map<string, string>(
  Object.entries(INDIAN_STATES).flatMap(([code, name]) => [
    [code, code],
    [name.toLowerCase(), code],
    [`${code} - ${name}`.toLowerCase(), code],
  ]),
);

/**
 * The GST state code of a state cell: the name (`Maharashtra`, any case), the code (`27`) or both
 * (`27 - Maharashtra`). Anything else is returned as typed, so the shared schema rejects it with
 * its own message ("Choose a state."). Blank stays blank.
 */
export function stateCodeOf(text: string): string {
  const value = text.trim().replace(/\s+/g, ' ');
  if (value === '') return '';
  const padded = /^\d$/.test(value) ? `0${value}` : value;
  return STATE_BY_TEXT.get(padded.toLowerCase()) ?? value;
}

export function stateColumn<K extends string>(
  key: K,
  header: string,
  required: boolean,
): SheetColumn<K> {
  return {
    key,
    header,
    required,
    format: 'text',
    list: STATE_NAMES,
    width: 22,
    hint: `${required ? 'Required' : 'Optional'}. Pick the state from the list (or type its 2-digit GST state code).`,
    example: 'Maharashtra',
  };
}

/** The columns at the start of the customer and supplier sheets. */
export const PARTY_COLUMNS: readonly SheetColumn<PartyKey>[] = [
  {
    key: 'code',
    header: 'Code',
    required: true,
    format: 'text',
    hint: 'Up to 20 characters: letters, digits, - / _. Stored in capitals. Must be new.',
    example: 'CUST-0001',
  },
  {
    key: 'name',
    header: 'Name',
    required: true,
    format: 'text',
    width: 30,
    hint: 'Up to 150 characters.',
    example: 'Shree Traders',
  },
  {
    key: 'contactPerson',
    header: 'Contact person',
    required: false,
    format: 'text',
    width: 22,
    hint: 'Optional, up to 100 characters.',
    example: 'Ramesh Patil',
  },
  {
    key: 'mobile',
    header: 'Mobile',
    required: false,
    format: 'text',
    hint: 'Optional. 10-digit Indian mobile number (+91 or 0 in front is removed).',
    example: '9876543210',
  },
  {
    key: 'email',
    header: 'Email',
    required: false,
    format: 'text',
    width: 26,
    hint: 'Optional.',
    example: 'accounts@shreetraders.in',
  },
  {
    key: 'gstin',
    header: 'GSTIN',
    required: false,
    format: 'text',
    hint: 'Optional, 15 characters. Its first two digits must match the state.',
    example: '27AAPFU0939F1ZV',
  },
];

export const PAYMENT_TERM_COLUMN: SheetColumn<'paymentTerm'> = {
  key: 'paymentTerm',
  header: 'Payment term',
  required: false,
  format: 'text',
  width: 20,
  hint: 'Optional. The NAME of an active payment term of your company (Masters → Payment terms).',
  example: 'Net 30',
};

/** The company's payment terms named in the file, by lower-cased name. */
export function loadPaymentTerms(
  t: TenantTx,
  rows: readonly SheetRow<'paymentTerm'>[],
): Promise<Map<string, CompanyRef>> {
  return companyRefs(
    t,
    {
      table: paymentTerms,
      companyId: paymentTerms.companyId,
      key: paymentTerms.name,
      id: paymentTerms.id,
      isActive: paymentTerms.isActive,
    },
    rows.map((row) => row.values.paymentTerm),
  );
}

/** The payment term id of a row's cell (null when blank or not usable; issues pushed). */
export function paymentTermIdOf(
  terms: ReadonlyMap<string, CompanyRef>,
  row: number,
  text: string,
  issues: RowIssue[],
): string | null {
  const ref = resolveRef(
    terms,
    text,
    { row, column: 'paymentTerm', label: 'Payment term', addFirst: 'add it under Payment terms' },
    issues,
  );
  return ref?.id ?? null;
}
