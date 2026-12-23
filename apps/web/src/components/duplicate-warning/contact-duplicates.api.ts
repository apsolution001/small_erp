/**
 * Duplicate mobile / email hint (contract `masters/contact-duplicates.ts`):
 *
 *   GET /masters/contact-duplicates?mobile=|email=&excludeType=&excludeId=
 *
 * One field per request, so each typed value is cached on its own (same value + same exclusion →
 * no new request). It is only a hint: errors are never retried and never shown.
 */
import {
  contactDuplicatesResponseSchema,
  type DuplicateMatch,
  type DuplicateRecordType,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { api, type ApiClient } from '@/core/api/client';

/** Which value is checked. */
export type DuplicateField = 'mobile' | 'email';

/**
 * The record the value belongs to, never its own duplicate. A customer, supplier or lead also
 * excludes its own contact persons (server side).
 */
export interface DuplicateExclude {
  readonly type: DuplicateRecordType;
  readonly id: string;
}

export const contactDuplicatesKeys = {
  all: ['masters', 'contact-duplicates'] as const,
  check: (field: DuplicateField, value: string, exclude: DuplicateExclude | null) =>
    [
      ...contactDuplicatesKeys.all,
      field,
      value,
      exclude?.type ?? null,
      exclude?.id ?? null,
    ] as const,
};

export function createContactDuplicatesApi(client: ApiClient = api) {
  return {
    check: (
      field: DuplicateField,
      value: string,
      exclude: DuplicateExclude | null,
      signal?: AbortSignal,
    ) =>
      client.get('/masters/contact-duplicates', contactDuplicatesResponseSchema, {
        query: { [field]: value, excludeType: exclude?.type, excludeId: exclude?.id },
        signal,
      }),
  };
}

export const contactDuplicatesApi = createContactDuplicatesApi();

const NO_MATCHES: readonly DuplicateMatch[] = [];

/** Who else uses `value` (`''` → no request, no matches). */
export function useContactDuplicates(
  field: DuplicateField,
  value: string,
  exclude: DuplicateExclude | null,
): readonly DuplicateMatch[] {
  const query = useQuery({
    queryKey: contactDuplicatesKeys.check(field, value, exclude),
    queryFn: async ({ signal }) =>
      (await contactDuplicatesApi.check(field, value, exclude, signal))[field],
    enabled: value !== '',
    retry: false,
  });
  return value === '' ? NO_MATCHES : (query.data ?? NO_MATCHES);
}
