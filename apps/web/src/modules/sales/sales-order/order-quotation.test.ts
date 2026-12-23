/**
 * The quotation dropdown of the sales order form (`sentQuotationOptions`): what it asks the API,
 * and when it adds the quotation saved on the order being edited, which the API leaves out.
 */
import { quotationListQuerySchema } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serveApi, type ApiCall } from '@/components/document/client-render-test-utils';
import type { OptionsQuery } from '@/core/options/options';
import type { QuotationRow } from '../quotation/quotation.api';
import { CUSTOMER, OTHER_CUSTOMER_ID, SENT_QUOTATION } from '../sales-test-data';
import { sentQuotationOptions, type KnownQuotation } from './order-quotation';

/** The quotation of the order being edited. */
const SAVED: KnownQuotation = {
  id: SENT_QUOTATION.id,
  number: 'QUO-1226-0007',
  savedForCustomerId: CUSTOMER.id,
};
/** A free quotation of the same customer, as the API lists it. */
const FREE_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';

const listRow = (overrides: Partial<QuotationRow>) => ({ ...SENT_QUOTATION, ...overrides });

let calls: ApiCall[];
let rows: QuotationRow[];

beforeEach(() => {
  rows = [listRow({ id: FREE_ID, number: 'QUO-1226-0009' })];
  calls = serveApi({
    'GET /sales/quotations': () => ({ items: rows, total: rows.length, page: 1, pageSize: 50 }),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function offered(
  customerId: string,
  known: KnownQuotation | null,
  query: OptionsQuery = {},
): Promise<string[]> {
  const source = sentQuotationOptions(customerId, known);
  const { items } = await source.fetch(query, new AbortController().signal);
  return items.map((item) => item.code ?? '');
}

describe('what the quotation dropdown asks for', () => {
  it('sent quotations without a sales order, of the chosen customer, matching the search', async () => {
    await offered(CUSTOMER.id, null, { q: 'QUO-12' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.query).toMatchObject({
      status: 'SENT',
      availableForOrder: 'true',
      customerId: CUSTOMER.id,
      q: 'QUO-12',
    });
    expect(quotationListQuerySchema.safeParse(calls[0]?.query).success).toBe(true);
  });

  it('of every customer while none is chosen', async () => {
    await offered('', null);
    expect(calls[0]?.query).toMatchObject({ status: 'SENT', availableForOrder: 'true' });
    expect(calls[0]?.query).not.toHaveProperty('customerId');
  });
});

describe('the quotation saved on the edited order', () => {
  it('is offered while chosen, and again after clearing it', async () => {
    expect(await offered(CUSTOMER.id, SAVED, { include: SAVED.id })).toEqual([
      'QUO-1226-0009',
      'QUO-1226-0007',
    ]);
    expect(await offered(CUSTOMER.id, SAVED)).toEqual(['QUO-1226-0009', 'QUO-1226-0007']);
  });

  it('is offered while no customer is chosen', async () => {
    expect(await offered('', SAVED)).toContain('QUO-1226-0007');
  });

  it('is hidden for another customer', async () => {
    expect(await offered(OTHER_CUSTOMER_ID, SAVED)).toEqual(['QUO-1226-0009']);
  });

  it('follows the search, in any letter case', async () => {
    expect(await offered(CUSTOMER.id, SAVED, { q: 'quo-1226-0007' })).toContain('QUO-1226-0007');
    expect(await offered(CUSTOMER.id, SAVED, { q: '0009' })).toEqual(['QUO-1226-0009']);
  });

  it('is listed once when the API lists it too', async () => {
    rows = [listRow({})];
    expect(await offered(CUSTOMER.id, SAVED, { include: SAVED.id })).toEqual(['QUO-1226-0007']);
  });

  it('a new order’s quotation is only kept while it is chosen', async () => {
    const known: KnownQuotation = { id: SAVED.id, number: SAVED.number };
    expect(await offered(CUSTOMER.id, known, { include: known.id })).toContain('QUO-1226-0007');
    expect(await offered(CUSTOMER.id, known)).toEqual(['QUO-1226-0009']);
  });
});
