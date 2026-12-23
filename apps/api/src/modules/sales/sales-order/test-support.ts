/**
 * Test helpers for sales orders and the documents made from them (no test framework imports): a
 * valid body, create / read / edit / act through the real API, order lines taken from a quotation,
 * and delivery challans against an order. Used by the posting and quotation link tests.
 */
import {
  deliveryChallanSchema,
  salesOrderSchema,
  type DeliveryChallan,
  type Quotation,
  type SalesOrder,
  type SalesOrderInput,
} from '@erp/shared';
import type { SignedInUser } from '../../settings/users/test-support.js';
import { expectStatus, type SalesCompany } from '../sales-common/test-support.js';

export const ORDERS_URL = '/api/sales/orders';
export const CHALLANS_URL = '/api/sales/delivery-challans';

/** A valid order for the Maharashtra customer: one line of steel (10 KG at 150), no quotation. */
export function orderInput(
  co: SalesCompany,
  overrides: Partial<SalesOrderInput> = {},
): SalesOrderInput {
  return {
    customerId: co.customerMh.id,
    documentDate: '2026-12-05',
    lines: [{ itemId: co.steel.id, qty: '10', rate: '150', discountPct: '0', gstRate: 18 }],
    ...overrides,
  };
}

/** What "Create sales order" on a quotation sends: the quotation and every line of it. */
export function fromQuotation(quotation: Quotation): Partial<SalesOrderInput> {
  return {
    customerId: quotation.customer.id,
    quotationId: quotation.id,
    lines: quotation.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.enteredQty,
      uomId: line.enteredUom.id,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: line.gstRate,
      quotationLineId: line.id,
    })),
  };
}

/** `POST /`; the raw response (the test checks its status). */
export function tryCreateOrder(
  co: SalesCompany,
  overrides: Partial<SalesOrderInput> = {},
  as: SignedInUser = co.admin,
) {
  return as.browser.post(ORDERS_URL, orderInput(co, overrides));
}

export async function createOrder(
  co: SalesCompany,
  overrides: Partial<SalesOrderInput> = {},
  as: SignedInUser = co.admin,
): Promise<SalesOrder> {
  const response = await tryCreateOrder(co, overrides, as);
  expectStatus(response, 201);
  return salesOrderSchema.parse(response.json());
}

export async function readOrder(co: SalesCompany, id: string): Promise<SalesOrder> {
  const response = await co.admin.browser.get(`${ORDERS_URL}/${id}`);
  expectStatus(response, 200);
  return salesOrderSchema.parse(response.json());
}

/** `PATCH /:id` with the full body; the raw response (the test checks its status). */
export function patchOrder(
  co: SalesCompany,
  id: string,
  overrides: Partial<SalesOrderInput> = {},
  as: SignedInUser = co.admin,
) {
  return as.browser.request({
    method: 'PATCH',
    url: `${ORDERS_URL}/${id}`,
    payload: orderInput(co, overrides),
  });
}

export async function editOrder(
  co: SalesCompany,
  id: string,
  overrides: Partial<SalesOrderInput> = {},
): Promise<SalesOrder> {
  const response = await patchOrder(co, id, overrides);
  expectStatus(response, 200);
  return salesOrderSchema.parse(response.json());
}

export async function actOnOrder(
  co: SalesCompany,
  id: string,
  action: 'post' | 'cancel',
): Promise<SalesOrder> {
  const response = await co.admin.browser.post(`${ORDERS_URL}/${id}/${action}`);
  expectStatus(response, 200);
  return salesOrderSchema.parse(response.json());
}

export async function deleteOrder(co: SalesCompany, id: string): Promise<void> {
  expectStatus(
    await co.admin.browser.request({ method: 'DELETE', url: `${ORDERS_URL}/${id}` }),
    204,
  );
}

/** A DRAFT challan delivering `qty` of the order's first line from the main warehouse. */
export async function createChallanFor(
  co: SalesCompany,
  order: SalesOrder,
  qty: string,
): Promise<DeliveryChallan> {
  const [line] = order.lines;
  if (!line) throw new Error(`Sales order ${order.id} has no line to deliver`);
  const response = await co.admin.browser.post(CHALLANS_URL, {
    customerId: order.customer.id,
    salesOrderId: order.id,
    documentDate: '2026-12-06',
    warehouseId: co.warehouse.id,
    lines: [{ itemId: line.item.id, qty, salesOrderLineId: line.id }],
  });
  expectStatus(response, 201);
  return deliveryChallanSchema.parse(response.json());
}

export async function actOnChallan(
  co: SalesCompany,
  id: string,
  action: 'post' | 'cancel',
): Promise<DeliveryChallan> {
  const response = await co.admin.browser.post(`${CHALLANS_URL}/${id}/${action}`);
  expectStatus(response, 200);
  return deliveryChallanSchema.parse(response.json());
}
