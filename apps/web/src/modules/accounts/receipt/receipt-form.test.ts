import type { Receipt, ReceivableOpenItem } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { formatBalance, formatReceivable } from '../accounts-format';
import { documentPage, isReportPartyType, sideOf } from '../party-sides';
import {
  emptyReceiptValues,
  fillReceiptOldestFirst,
  mapReceiptErrorPath,
  receiptAllocationRows,
  receiptRowLabel,
  toReceiptFormValues,
  toReceiptInput,
} from './receipt-form';

const INV1 = '11111111-1111-4111-8111-111111111111';
const INV2 = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';

const OPEN: ReceivableOpenItem[] = [
  {
    targetType: 'OPENING',
    salesInvoiceId: null,
    number: null,
    documentDate: '2026-04-01',
    dueDate: '2026-04-01',
    total: '500.00',
    paid: '0.00',
    balance: '500.00',
  },
  {
    targetType: 'INVOICE',
    salesInvoiceId: INV1,
    number: 'INV-1126-0001',
    documentDate: '2026-11-01',
    dueDate: '2026-11-15',
    total: '1180.00',
    paid: '180.00',
    balance: '1000.00',
  },
  {
    targetType: 'INVOICE',
    salesInvoiceId: INV2,
    number: 'INV-1126-0002',
    documentDate: '2026-11-05',
    dueDate: '2026-11-20',
    total: '1180.00',
    paid: '0.00',
    balance: '1180.00',
  },
];

const DRAFT: Receipt = {
  id: '44444444-4444-4444-8444-444444444444',
  number: null,
  status: 'DRAFT',
  documentDate: '2026-12-10',
  notes: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  postedAt: null,
  cancelledAt: null,
  customer: { id: '55555555-5555-4555-8555-555555555555', code: 'CUS-A', name: 'Customer A' },
  mode: 'UPI',
  referenceNo: 'UTR-1',
  referenceDate: null,
  amount: '900.00',
  tdsAmount: '10.00',
  allocatedTotal: '910.00',
  onAccountAmount: '0.00',
  allocations: [
    {
      id: '66666666-6666-4666-8666-666666666666',
      targetType: 'INVOICE',
      invoice: {
        id: GONE,
        number: 'INV-1026-0009',
        documentDate: '2026-10-01',
        dueDate: null,
        grandTotal: '910.00',
      },
      amount: '910.00',
    },
  ],
};

describe('receipt form', () => {
  const rows = receiptAllocationRows(OPEN, null);

  it('lists the open items, then saved lines that are no longer open', () => {
    expect(rows.map((row) => row.key)).toEqual(['OPENING', INV1, INV2]);
    const withDraft = receiptAllocationRows(OPEN, DRAFT);
    expect(withDraft.map((row) => [row.key, row.balance, row.paid])).toEqual([
      ['OPENING', '500.00', '0.00'],
      [INV1, '1000.00', '180.00'],
      [INV2, '1180.00', '0.00'],
      [GONE, '0.00', ''],
    ]);
    expect(withDraft.map((row) => receiptRowLabel(row))).toEqual([
      'Opening balance',
      'INV-1126-0001',
      'INV-1126-0002',
      'INV-1026-0009',
    ]);
  });

  it('sends only rows with an amount, in table order, and maps line errors back to them', () => {
    const values = {
      ...emptyReceiptValues('2026-12-10'),
      customerId: 'c',
      mode: 'CASH' as const,
      amount: '1500',
      allocations: { [INV2]: '1180', OPENING: '', [INV1]: ' 320 ' },
    };
    const { input, keys } = toReceiptInput(values, rows);
    expect(keys).toEqual([INV1, INV2]);
    expect(input.allocations).toEqual([
      { targetType: 'INVOICE', salesInvoiceId: INV1, amount: '320' },
      { targetType: 'INVOICE', salesInvoiceId: INV2, amount: '1180' },
    ]);
    expect(mapReceiptErrorPath('allocations.1.amount', keys)).toBe(`allocations.${INV2}`);
    expect(mapReceiptErrorPath('allocations.5.amount', keys)).toBeNull();
    expect(mapReceiptErrorPath('allocations', keys)).toBeNull();
    expect(mapReceiptErrorPath('tdsAmount', keys)).toBe('tdsAmount');
  });

  it('round-trips a saved draft', () => {
    expect(toReceiptFormValues(DRAFT)).toMatchObject({
      mode: 'UPI',
      referenceNo: 'UTR-1',
      referenceDate: '',
      allocations: { [GONE]: '910.00' },
    });
  });

  it('fills amount + TDS oldest first; the rest of the last row stays open', () => {
    const filled = fillReceiptOldestFirst(rows, 1_700_00n);
    expect([...filled.entries()]).toEqual([
      ['OPENING', 500_00n],
      [INV1, 1000_00n],
      [INV2, 200_00n],
    ]);
    expect(fillReceiptOldestFirst(rows, 0n).size).toBe(0);
    // More than everything open: each row takes its balance, the rest stays on account.
    expect([...fillReceiptOldestFirst(rows, 9_999_00n).values()]).toEqual([
      500_00n,
      1000_00n,
      1180_00n,
    ]);
  });
});

describe('receivable reports helpers', () => {
  it('shows a receivable balance as Dr (owed to us) or Cr (advance)', () => {
    expect(formatReceivable('1250.00')).toMatch(/1,250\.00 Dr/);
    expect(formatReceivable('-300.00')).toMatch(/300\.00 Cr/);
    expect(formatBalance('-300.00', 'PAYABLE')).toMatch(/300\.00 Dr/);
  });

  it('reads the party type from the URL and links each document kind', () => {
    expect(sideOf(undefined)).toBe('SUPPLIER');
    expect(sideOf('CUSTOMER')).toBe('CUSTOMER');
    expect(isReportPartyType('CUSTOMER')).toBe(true);
    expect(isReportPartyType('EMPLOYEE')).toBe(false);
    expect(documentPage('RECEIPT', 'x')).toEqual({
      to: '/accounts/receipts/x',
      permission: 'accounts.receipt.view',
    });
    expect(documentPage('SALES_INVOICE', 'x')?.permission).toBe('sales.invoice.view');
    expect(documentPage('OPENING', 'x')).toBeNull();
  });
});
