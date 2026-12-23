/**
 * Test helpers for quotations linked to a CRM lead (no test framework imports): a valid body,
 * create / edit / act through the real API, leads of a customer, the company's stages and which
 * one is the quotation stage. Used by the quotation, lead stage and lead timeline tests.
 */
import {
  leadDetailSchema,
  leadStageListResponseSchema,
  quotationSchema,
  type LeadDetail,
  type LeadStage,
  type Quotation,
  type QuotationInput,
} from '@erp/shared';
import type { SignedInUser } from '../../settings/users/test-support.js';
import { expectStatus, type SalesCompany } from '../sales-common/test-support.js';

export const QUOTATIONS_URL = '/api/sales/quotations';
export const LEAD_STAGES_URL = '/api/crm/lead-stages';

/** A valid draft for the Maharashtra customer; one line of steel, no lead. */
export function quotationInput(
  co: SalesCompany,
  overrides: Partial<QuotationInput> = {},
): QuotationInput {
  return {
    customerId: co.customerMh.id,
    documentDate: '2026-12-05',
    lines: [{ itemId: co.steel.id, qty: '10', rate: '150', discountPct: '0', gstRate: 18 }],
    ...overrides,
  };
}

export async function createQuotation(
  co: SalesCompany,
  overrides: Partial<QuotationInput> = {},
  as: SignedInUser = co.admin,
): Promise<Quotation> {
  const response = await as.browser.post(QUOTATIONS_URL, quotationInput(co, overrides));
  expectStatus(response, 201);
  return quotationSchema.parse(response.json());
}

export async function readQuotation(co: SalesCompany, id: string): Promise<Quotation> {
  const response = await co.admin.browser.get(`${QUOTATIONS_URL}/${id}`);
  expectStatus(response, 200);
  return quotationSchema.parse(response.json());
}

/** `PATCH /:id` with the full body; the raw response (the test checks its status). */
export function patchQuotation(
  co: SalesCompany,
  id: string,
  overrides: Partial<QuotationInput> = {},
  as: SignedInUser = co.admin,
) {
  return as.browser.request({
    method: 'PATCH',
    url: `${QUOTATIONS_URL}/${id}`,
    payload: quotationInput(co, overrides),
  });
}

export async function editQuotation(
  co: SalesCompany,
  id: string,
  overrides: Partial<QuotationInput> = {},
): Promise<Quotation> {
  const response = await patchQuotation(co, id, overrides);
  expectStatus(response, 200);
  return quotationSchema.parse(response.json());
}

export async function actOnQuotation(
  co: SalesCompany,
  id: string,
  action: 'post' | 'cancel',
): Promise<Quotation> {
  const response = await co.admin.browser.post(`${QUOTATIONS_URL}/${id}/${action}`);
  expectStatus(response, 200);
  return quotationSchema.parse(response.json());
}

export async function deleteQuotation(co: SalesCompany, id: string): Promise<void> {
  expectStatus(
    await co.admin.browser.request({ method: 'DELETE', url: `${QUOTATIONS_URL}/${id}` }),
    204,
  );
}

export async function leadStagesOf(as: SignedInUser): Promise<LeadStage[]> {
  const response = await as.browser.get(LEAD_STAGES_URL);
  expectStatus(response, 200);
  return leadStageListResponseSchema.parse(response.json()).items;
}

export async function leadStageNamed(as: SignedInUser, name: string): Promise<LeadStage> {
  const found = (await leadStagesOf(as)).find((stage) => stage.name === name);
  if (!found) throw new Error(`No lead stage named ${name}`);
  return found;
}

/** `PUT /api/crm/lead-stages/quotation-stage`; the raw response. */
export function putQuotationStage(as: SignedInUser, stageId: string | null) {
  return as.browser.request({
    method: 'PUT',
    url: `${LEAD_STAGES_URL}/quotation-stage`,
    payload: { stageId },
  });
}

/**
 * A CRM lead of the company's Maharashtra customer (another customer, or null for none), in the
 * stage named `stageName` (default New).
 */
export async function addCustomerLead(
  co: SalesCompany,
  personName: string,
  options: { customerId?: string | null; stageName?: string } = {},
): Promise<LeadDetail> {
  const { customerId = co.customerMh.id, stageName = 'New' } = options;
  const response = await co.admin.browser.post('/api/crm/leads', {
    personName,
    source: 'OTHER',
    customerId,
    stageId: (await leadStageNamed(co.admin, stageName)).id,
  });
  expectStatus(response, 201);
  return leadDetailSchema.parse(response.json());
}

export async function readLead(co: SalesCompany, id: string): Promise<LeadDetail> {
  const response = await co.admin.browser.get(`/api/crm/leads/${id}`);
  expectStatus(response, 200);
  return leadDetailSchema.parse(response.json());
}

/** Moves a lead on the board, as a user would. */
export async function moveLead(co: SalesCompany, id: string, stageName: string): Promise<void> {
  const response = await co.admin.browser.request({
    method: 'PATCH',
    url: `/api/crm/leads/${id}/stage`,
    payload: { stageId: (await leadStageNamed(co.admin, stageName)).id },
  });
  expectStatus(response, 200);
}
