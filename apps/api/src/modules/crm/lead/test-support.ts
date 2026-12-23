/**
 * Test helpers shared by the CRM lead and follow-up tests (no test framework imports): company
 * users to assign, customers, custom roles and error-body readers.
 */
import {
  apiErrorBodySchema,
  companyUserSchema,
  customerSchema,
  leadDetailSchema,
  type Customer,
  type CustomerInput,
  type LeadDetail,
  type LeadInput,
} from '@erp/shared';
import type { LightMyRequestResponse } from 'fastify';
import { nextEmail } from '../../../core/auth/test-support.js';
import { roleIdByName, type SignedInUser } from '../../settings/users/test-support.js';

export function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

export function fieldsOf(response: LightMyRequestResponse) {
  return errorOf(response).details?.fields as { path: string; code?: string; message: string }[];
}

function expectStatus(response: LightMyRequestResponse, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}

/** A Staff user of the admin's company (never signed in); deactivated when `active` is false. */
export async function addCompanyUser(
  admin: SignedInUser,
  name: string,
  active = true,
): Promise<string> {
  const created = await admin.browser.post('/api/settings/users', {
    name,
    email: nextEmail('crm'),
    roleId: await roleIdByName(admin, 'Staff'),
    temporaryPassword: 'Temporary-pass-2026',
  });
  expectStatus(created, 201);
  const { id } = companyUserSchema.parse(created.json());
  if (!active) expectStatus(await admin.browser.post(`/api/settings/users/${id}/deactivate`), 200);
  return id;
}

/** A custom role with exactly these permissions. */
export async function addRole(
  admin: SignedInUser,
  name: string,
  permissions: string[],
): Promise<void> {
  expectStatus(await admin.browser.post('/api/settings/roles', { name, permissions }), 201);
}

/** A valid customer body (Maharashtra billing). */
export function customerInput(code: string, overrides: Partial<CustomerInput> = {}): CustomerInput {
  return {
    code,
    name: `Customer ${code}`,
    billing: { address: '1 Main Road', city: 'Pune', stateCode: '27', pincode: '411001' },
    ...overrides,
  };
}

export async function addCustomer(
  admin: SignedInUser,
  code: string,
  active = true,
): Promise<Customer> {
  const created = await admin.browser.post('/api/masters/customers', customerInput(code));
  expectStatus(created, 201);
  const customer = customerSchema.parse(created.json());
  if (!active) {
    expectStatus(await admin.browser.post(`/api/masters/customers/${customer.id}/deactivate`), 200);
  }
  return customer;
}

export async function addLead(as: SignedInUser, body: LeadInput): Promise<LeadDetail> {
  const created = await as.browser.post('/api/crm/leads', body);
  expectStatus(created, 201);
  return leadDetailSchema.parse(created.json());
}
