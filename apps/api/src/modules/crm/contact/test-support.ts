/**
 * Test helpers of the contact person tests (no test framework imports): supplier and lead bodies
 * and records, the owners a contact person can belong to. Customers come from
 * `../lead/test-support.ts` (`customerInput`, `addCustomer`).
 */
import { supplierSchema, type LeadInput, type Supplier, type SupplierInput } from '@erp/shared';
import type { LightMyRequestResponse } from 'fastify';
import type { SignedInUser } from '../../settings/users/test-support.js';

function expectStatus(response: LightMyRequestResponse, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}

/** A valid supplier body (Maharashtra address). */
export function supplierInput(code: string, overrides: Partial<SupplierInput> = {}): SupplierInput {
  return {
    code,
    name: `Supplier ${code}`,
    address: { address: '12 Industrial Estate', city: 'Pune', stateCode: '27', pincode: '411001' },
    ...overrides,
  };
}

/** Creates a supplier through the Supplier API (deactivated when `active` is false). */
export async function addSupplier(
  as: SignedInUser,
  code: string,
  overrides: Partial<SupplierInput> = {},
  active = true,
): Promise<Supplier> {
  const created = await as.browser.post('/api/masters/suppliers', supplierInput(code, overrides));
  expectStatus(created, 201);
  const supplier = supplierSchema.parse(created.json());
  if (!active) {
    expectStatus(await as.browser.post(`/api/masters/suppliers/${supplier.id}/deactivate`), 200);
  }
  return supplier;
}

/** A valid lead body (source Referral, nobody assigned). */
export function leadInput(personName: string, overrides: Partial<LeadInput> = {}): LeadInput {
  return { personName, source: 'REFERRAL', ...overrides };
}
