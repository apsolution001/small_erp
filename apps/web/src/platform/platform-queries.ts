/**
 * Query keys of the master admin area (all under `['platform', …]`, in the platform QueryClient)
 * and the one refresh every change uses.
 */
import type { LoginAuditSourceFilter } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import { platformSessionQueryHash } from './auth/platform-session';
import type { PaymentQuoteQuery, PlatformListQuery } from './platform.api';

/** How often a screen that shows who is online asks again. */
export const ONLINE_REFRESH_MS = 60_000;

export const platformKeys = {
  dashboard: ['platform', 'dashboard'] as const,
  organizations: ['platform', 'organizations'] as const,
  organizationList: (query: PlatformListQuery) =>
    ['platform', 'organizations', 'list', query] as const,
  organization: (id: string) => ['platform', 'organizations', 'detail', id] as const,
  audit: (id: string, query: PlatformListQuery) =>
    ['platform', 'organizations', 'audit', id, query] as const,
  emailUsage: (id: string, month: string | null) =>
    ['platform', 'organizations', 'email-usage', id, month] as const,
  sessions: (id: string) => ['platform', 'organizations', 'sessions', id] as const,
  quote: (id: string, query: PaymentQuoteQuery) =>
    ['platform', 'organizations', 'quote', id, query] as const,
  organizationPayments: (id: string, query: PlatformListQuery) =>
    ['platform', 'organizations', 'payments', id, query] as const,
  payments: (query: PlatformListQuery) => ['platform', 'payments', query] as const,
  due: (query: PlatformListQuery) => ['platform', 'due', query] as const,
  /** Organization picker of filters (search + the chosen id). */
  organizationOptions: ['platform', 'organizations', 'options'] as const,
  loginAudit: (query: PlatformListQuery) => ['platform', 'login-audit', 'list', query] as const,
  loginAuditSummary: (source: LoginAuditSourceFilter) =>
    ['platform', 'login-audit', 'summary', source] as const,
  securityAlerts: ['platform', 'login-audit', 'alerts'] as const,
};

/**
 * After any change (payment recorded or cancelled, suspend, seats): every platform screen may show
 * it (dashboard money, due list, organization status, payments list), so all platform data is
 * marked stale. The session is left alone.
 */
export function refreshPlatformData(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => query.queryHash !== platformSessionQueryHash,
  });
}
