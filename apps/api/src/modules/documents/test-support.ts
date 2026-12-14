/**
 * Test helpers every document test shares (no test framework imports): readers of the API error
 * body and a status assertion that prints the body when it fails.
 */
import { apiErrorBodySchema } from '@erp/shared';
import type { LightMyRequestResponse } from 'fastify';

export function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

export function fieldsOf(response: LightMyRequestResponse) {
  return (errorOf(response).details?.fields ?? []) as {
    path: string;
    code?: string;
    message: string;
  }[];
}

export function expectStatus(response: LightMyRequestResponse, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}
