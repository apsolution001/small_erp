/** Test seeds of the invoice email tests (no test framework imports). */
import { salesInvoiceSchema, type SalesInvoice } from '@erp/shared';
import type { Db } from '../../../db/client.js';
import { expectStatus, type SalesCompany } from '../sales-common/test-support.js';
import { seedChallan } from '../sales-invoice/test-support.js';

const INVOICES = '/api/sales/invoices';

/** A draft invoice of 1 KG steel @ 150 + 18 % = 177.00, through the API. Seed the stock first. */
export async function draftInvoice(db: Db, co: SalesCompany): Promise<SalesInvoice> {
  const challan = await seedChallan(db, co, {
    customerId: co.customerMh.id,
    lines: [{ itemId: co.steel.id, qty: '1' }],
  });
  const response = await co.admin.browser.post(INVOICES, {
    customerId: co.customerMh.id,
    deliveryChallanIds: [challan.id],
    documentDate: '2026-12-05',
    paymentTermId: co.paymentTermId,
    lines: [
      {
        itemId: co.steel.id,
        qty: '1',
        rate: '150',
        gstRate: 18,
        deliveryChallanLineId: challan.lineIds[0] ?? '',
      },
    ],
  });
  expectStatus(response, 201);
  return salesInvoiceSchema.parse(response.json());
}

async function act(co: SalesCompany, id: string, action: 'post' | 'cancel') {
  const response = await co.admin.browser.post(`${INVOICES}/${id}/${action}`);
  expectStatus(response, 200);
  return salesInvoiceSchema.parse(response.json());
}

export async function postedInvoice(db: Db, co: SalesCompany): Promise<SalesInvoice> {
  return act(co, (await draftInvoice(db, co)).id, 'post');
}

export function cancelInvoice(co: SalesCompany, id: string): Promise<SalesInvoice> {
  return act(co, id, 'cancel');
}
