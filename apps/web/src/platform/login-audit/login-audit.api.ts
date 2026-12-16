/**
 * Login audit of the master admin: list config, URL filters, query hooks and the organization
 * picker's source. Contract: `@erp/shared` platform/platform-login-audit.ts.
 *
 * URL state: page / pageSize and the fixed-value filters `result` and `source` live in the list
 * state; the date range, organization, search and IP are URL filters (checked one by one, a
 * malformed value is ignored, never sent).
 */
import {
  loginAuditResultFilterSchema,
  OPTIONS_LIMIT,
  type LoginAuditSourceFilter,
  type Option,
} from '@erp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { isIsoDate, isUuid, type UrlFilterSpec } from '@/components/document/document-list';
import { isApiError } from '@/core/api/api-error';
import type { OptionsSource } from '@/core/options/options';
import { platformApi, type PlatformListQuery } from '../platform.api';
import { platformKeys } from '../platform-queries';

/** Same limits as the API (`platformLoginAuditQuerySchema`). */
export const LOGIN_AUDIT_SEARCH_MAX = 200;
export const LOGIN_AUDIT_IP_MAX = 100;
/** The organization list's own search limit (`pageQuerySchema`). */
const ORGANIZATION_SEARCH_MAX = 100;

/** Newest first, no sort or text search of the DataTable (the page has its own search box). */
export const LOGIN_AUDIT_LIST: ListConfig<never> = {
  sortable: [],
  filters: {
    result: loginAuditResultFilterSchema.options,
    // `all` is the API default: no filter.
    source: ['organization', 'team'],
  },
};

const withinLength = (max: number) => (value: string) => value.trim() !== '' && value.length <= max;

export const LOGIN_AUDIT_URL_FILTERS = {
  from: isIsoDate,
  to: isIsoDate,
  companyId: isUuid,
  search: withinLength(LOGIN_AUDIT_SEARCH_MAX),
  ip: withinLength(LOGIN_AUDIT_IP_MAX),
} as const satisfies UrlFilterSpec<string>;

export type LoginAuditUrlFilter = keyof typeof LOGIN_AUDIT_URL_FILTERS;

export function useLoginAudit(query: PlatformListQuery) {
  return useQuery({
    queryKey: platformKeys.loginAudit(query),
    queryFn: ({ signal }) => platformApi.loginAudit(query, signal),
    placeholderData: keepPreviousData,
  });
}

export function useLoginAuditSummary(source: LoginAuditSourceFilter) {
  return useQuery({
    queryKey: platformKeys.loginAuditSummary(source),
    queryFn: ({ signal }) => platformApi.loginAuditSummary(source, signal),
    placeholderData: keepPreviousData,
  });
}

function toOption(organization: { id: string; name: string }): Option {
  return { id: organization.id, code: null, name: organization.name, isActive: true };
}

/**
 * Organizations for a filter picker, searched by name on the existing organization list endpoint
 * (first 50 by name). The chosen organization (`include`, e.g. set from a row or a shared URL)
 * may not be among them: its name then comes from the organization's detail. An id that is no
 * organization (404) is simply not offered.
 */
export const organizationOptionsSource: OptionsSource = {
  key: platformKeys.organizationOptions,
  fetch: async (query, signal) => {
    const page = await platformApi.organizations(
      {
        q: query.q?.slice(0, ORGANIZATION_SEARCH_MAX),
        sort: 'name',
        dir: 'asc',
        page: 1,
        pageSize: OPTIONS_LIMIT,
      },
      signal,
    );
    const items = page.items.map(toOption);
    const include = query.include;
    if (include !== undefined && !items.some((option) => option.id === include)) {
      try {
        const detail = await platformApi.organization(include, signal);
        items.unshift(toOption(detail.organization));
      } catch (error) {
        if (!(isApiError(error) && error.status === 404)) throw error;
      }
    }
    return { items, truncated: page.total > page.items.length };
  },
};
