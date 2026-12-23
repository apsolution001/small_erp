/**
 * What a write on a sales order or quotation makes other screens ask for again: the quotation (its
 * "Open sales order" link) and the quotation dropdown after an order changed, the leads after a
 * quotation changed.
 */
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refusal, serveApi } from '@/components/document/client-render-test-utils';
import { callHook, isStale } from '@/core/api/hook-test-utils';
import { leadApi } from '@/modules/crm/lead/lead.api';
import { leadStageKeys } from '@/modules/crm/lead-stage/lead-stage.api';
import { toQuotationFormValues, toQuotationInput } from './quotation/quotation-form';
import { quotationApi, SENT_OPTIONS_KEY } from './quotation/quotation.api';
import { toSalesOrderFormValues, toSalesOrderInput } from './sales-order/sales-order-form';
import { salesOrderApi } from './sales-order/sales-order.api';
import { CONFIRMED_ORDER, DRAFT_ORDER, DRAFT_QUOTATION, SENT_QUOTATION } from './sales-test-data';

const QUOTATION_KEY = quotationApi.keys.detail(SENT_QUOTATION.id);
/** One loaded page of the order form's quotation dropdown. */
const DROPDOWN_KEY = [...SENT_OPTIONS_KEY, '', '', {}];
/** One loaded page of the challan form's sales order dropdown. */
const OPEN_ORDERS_KEY = ['sales', 'order', 'open-options', '', '', {}];
const LEAD_KEY = leadApi.keys.detail('7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d');

function cacheWith(...keys: (readonly unknown[])[]): QueryClient {
  const client = new QueryClient();
  for (const key of keys) client.setQueryData(key, {});
  return client;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('after a sales order is written', () => {
  const orderInput = toSalesOrderInput(toSalesOrderFormValues(DRAFT_ORDER));
  const ORDER = `/sales/orders/${CONFIRMED_ORDER.id}`;
  const writes: Record<string, (client: QueryClient) => Promise<unknown>> = {
    created: (client) => callHook(client, () => salesOrderApi.useCreate()).mutateAsync(orderInput),
    edited: (client) =>
      callHook(client, () => salesOrderApi.useUpdate(CONFIRMED_ORDER.id)).mutateAsync(orderInput),
    posted: (client) =>
      callHook(client, () => salesOrderApi.usePost(CONFIRMED_ORDER.id)).mutateAsync(),
    cancelled: (client) =>
      callHook(client, () => salesOrderApi.useCancel(CONFIRMED_ORDER.id)).mutateAsync(),
    deleted: (client) =>
      callHook(client, () => salesOrderApi.useDelete(CONFIRMED_ORDER.id)).mutateAsync(),
  };

  it.each(Object.keys(writes))(
    '%s: the quotation, its dropdown and the challan form’s orders are refreshed',
    async (name) => {
      serveApi({
        'POST /sales/orders': () => CONFIRMED_ORDER,
        [`PATCH ${ORDER}`]: () => CONFIRMED_ORDER,
        [`POST ${ORDER}/post`]: () => ({}),
        [`POST ${ORDER}/cancel`]: () => ({}),
        [`DELETE ${ORDER}`]: () => undefined,
      });
      const client = cacheWith(QUOTATION_KEY, DROPDOWN_KEY, OPEN_ORDERS_KEY);
      await writes[name]?.(client);
      expect(isStale(client, QUOTATION_KEY)).toBe(true);
      expect(isStale(client, DROPDOWN_KEY)).toBe(true);
      expect(isStale(client, OPEN_ORDERS_KEY)).toBe(true);
    },
  );

  it('created: the saved order is cached as the server answered it', async () => {
    serveApi({ 'POST /sales/orders': () => CONFIRMED_ORDER });
    const client = cacheWith();
    await writes.created?.(client);
    const key = salesOrderApi.keys.detail(CONFIRMED_ORDER.id);
    expect(client.getQueryData(key)).toEqual(CONFIRMED_ORDER);
    expect(isStale(client, key)).toBe(false);
  });

  it('a refused order refreshes nothing', async () => {
    serveApi({
      'POST /sales/orders': () => refusal(409, 'not_allowed', 'It already has a sales order.'),
    });
    const client = cacheWith(QUOTATION_KEY, DROPDOWN_KEY);
    await expect(writes.created?.(client)).rejects.toThrow('It already has a sales order.');
    expect(isStale(client, QUOTATION_KEY)).toBe(false);
    expect(isStale(client, DROPDOWN_KEY)).toBe(false);
  });
});

describe('after a quotation is written', () => {
  const quotationInput = toQuotationInput(toQuotationFormValues(DRAFT_QUOTATION));
  const QUOTATION = `/sales/quotations/${SENT_QUOTATION.id}`;
  const writes: Record<string, (client: QueryClient) => Promise<unknown>> = {
    created: (client) =>
      callHook(client, () => quotationApi.useCreate()).mutateAsync(quotationInput),
    edited: (client) =>
      callHook(client, () => quotationApi.useUpdate(SENT_QUOTATION.id)).mutateAsync(quotationInput),
    posted: (client) =>
      callHook(client, () => quotationApi.usePost(SENT_QUOTATION.id)).mutateAsync(),
    cancelled: (client) =>
      callHook(client, () => quotationApi.useCancel(SENT_QUOTATION.id)).mutateAsync(),
    deleted: (client) =>
      callHook(client, () => quotationApi.useDelete(SENT_QUOTATION.id)).mutateAsync(),
  };

  it.each(Object.keys(writes))(
    '%s: the leads, lead stages and the order form’s dropdown are refreshed',
    async (name) => {
      serveApi({
        'POST /sales/quotations': () => SENT_QUOTATION,
        [`PATCH ${QUOTATION}`]: () => SENT_QUOTATION,
        [`POST ${QUOTATION}/post`]: () => ({}),
        [`POST ${QUOTATION}/cancel`]: () => ({}),
        [`DELETE ${QUOTATION}`]: () => undefined,
      });
      const client = cacheWith(LEAD_KEY, leadStageKeys.list, DROPDOWN_KEY);
      await writes[name]?.(client);
      expect(isStale(client, LEAD_KEY)).toBe(true);
      expect(isStale(client, leadStageKeys.list)).toBe(true);
      expect(isStale(client, DROPDOWN_KEY)).toBe(true);
    },
  );

  it('created: the saved quotation is cached as the server answered it', async () => {
    serveApi({ 'POST /sales/quotations': () => SENT_QUOTATION });
    const client = cacheWith();
    await writes.created?.(client);
    expect(client.getQueryData(QUOTATION_KEY)).toEqual(SENT_QUOTATION);
    expect(isStale(client, QUOTATION_KEY)).toBe(false);
  });
});
