/**
 * Typed client of the master admin API (`/api/platform/*`), on the shared contract in
 * `@erp/shared` (platform/platform-auth.ts, organizations.ts, platform-payments.ts,
 * platform-dashboard.ts, platform-login-audit.ts). Every call names its response schema, so answers are typed and, in dev
 * and tests, checked against the contract. Screens never call these directly: each feature wraps
 * them in TanStack Query hooks (`<feature>.api.ts`), inside the platform's own QueryClient
 * (`platform-query-client.ts`).
 *
 *   POST /platform/auth/login | logout | change-password, GET /platform/auth/me
 *   GET  /platform/dashboard
 *   GET  /platform/organizations?page&pageSize&q&sort&dir&status
 *   GET  /platform/organizations/:id
 *   GET  /platform/organizations/:id/audit?page&pageSize
 *   POST /platform/organizations/:id/suspend {reason} | unsuspend | seats {seats}
 *   POST /platform/organizations/:id/auto-renewal/cancel
 *   GET  /platform/organizations/:id/payments?…           (one organization's payments, paged)
 *   GET  /platform/organizations/:id/payments/quote?kind&seats&months&receivedOn
 *   POST /platform/organizations/:id/payments              (record)
 *   POST /platform/organizations/:id/payments/:paymentId/cancel {reason}
 *   GET  /platform/payments?page&pageSize&q&sort&dir&status&mode&kind&dateFrom&dateTo
 *   GET  /platform/payments/due?page&pageSize&q&sort&dir&status
 *   GET  /platform/payments/:paymentId/receipt.pdf
 *   GET  /platform/login-audit?page&pageSize&from&to&companyId&result&search&ip&source
 *   GET  /platform/login-audit/summary?source
 */
import {
  EMAIL_USAGE_ROUTE,
  ORGANIZATION_SESSIONS_ROUTE,
  organizationSessionsSchema,
  SECURITY_ALERTS_ROUTE,
  securityAlertsSchema,
  emailUsageSchema,
  companySubscriptionSchema,
  organizationDetailSchema,
  organizationListResponseSchema,
  PLATFORM_AUTH_ROUTES,
  PLATFORM_DASHBOARD_ROUTES,
  PLATFORM_LOGIN_AUDIT_ROUTES,
  PLATFORM_ORGANIZATION_ROUTES,
  PLATFORM_PAYMENT_ROUTES,
  platformAuditListResponseSchema,
  platformDashboardSchema,
  platformDueListResponseSchema,
  platformLoginAuditListResponseSchema,
  platformLoginAuditSummarySchema,
  platformPaymentListResponseSchema,
  platformPaymentQuoteSchema,
  platformSessionResponseSchema,
  subscriptionPaymentSchema,
  type OrganizationSeatsInput,
  type OrganizationSuspendInput,
  type LoginAuditSourceFilter,
  type PlatformChangePasswordRequest,
  type PlatformLoginRequest,
  type PlatformSessionResponse,
  type SubscriptionPaymentCancelInput,
  type SubscriptionPaymentInput,
  type SubscriptionPaymentKind,
} from '@erp/shared';
import { z } from 'zod';
import { isApiError } from '@/core/api/api-error';
import { api, type ApiClient, type DownloadedFile } from '@/core/api/client';

/** A list query as the DataTable list state builds it (`toDocumentListQuery`). */
export type PlatformListQuery = Record<string, string | number | undefined>;

/**
 * The quote's query as the form holds it: the text the user typed (the API validates it, with
 * the same rules and refusals as recording the payment). `receivedOn` empty = today (India).
 */
export interface PaymentQuoteQuery {
  kind: SubscriptionPaymentKind;
  seats: string;
  months: string;
  receivedOn: string;
}

/** `:id` / `:paymentId` of a shared route template, URL-encoded. */
function fill(template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(/:(\w+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing route parameter :${name} in ${template}`);
    return encodeURIComponent(value);
  });
}

const ORGS = PLATFORM_ORGANIZATION_ROUTES;

export function createPlatformApi(client: ApiClient = api) {
  return {
    /* ---------------------------------------------------------------- auth */

    /** The platform session, or `null` when not logged in (401). Other failures are thrown. */
    async me(signal?: AbortSignal): Promise<PlatformSessionResponse | null> {
      try {
        return await client.get(
          PLATFORM_AUTH_ROUTES.me,
          platformSessionResponseSchema,
          signal ? { signal } : {},
        );
      } catch (error) {
        if (isApiError(error) && error.status === 401) return null;
        throw error;
      }
    },
    login: (body: PlatformLoginRequest) =>
      client.post(PLATFORM_AUTH_ROUTES.login, platformSessionResponseSchema, body),
    /** Ends the session; a session that had already ended (401) counts as logged out. */
    async logout(): Promise<void> {
      try {
        await client.post(PLATFORM_AUTH_ROUTES.logout, z.undefined());
      } catch (error) {
        if (isApiError(error) && error.status === 401) return;
        throw error;
      }
    },
    changePassword: (body: PlatformChangePasswordRequest) =>
      client.post(PLATFORM_AUTH_ROUTES.changePassword, platformSessionResponseSchema, body),

    /* ----------------------------------------------------------- dashboard */

    dashboard: (signal?: AbortSignal) =>
      client.get(PLATFORM_DASHBOARD_ROUTES.summary, platformDashboardSchema, { signal }),

    /* -------------------------------------------------------- organizations */

    organizations: (query: PlatformListQuery, signal?: AbortSignal) =>
      client.get(ORGS.list, organizationListResponseSchema, { query, signal }),
    organization: (id: string, signal?: AbortSignal) =>
      client.get(fill(ORGS.detail, { id }), organizationDetailSchema, { signal }),
    audit: (id: string, query: PlatformListQuery, signal?: AbortSignal) =>
      client.get(fill(ORGS.audit, { id }), platformAuditListResponseSchema, { query, signal }),
    /** Emails sent per user in `month` (null: this month) and per month. */
    sessions: (id: string, signal?: AbortSignal) =>
      client.get(fill(ORGANIZATION_SESSIONS_ROUTE, { id }), organizationSessionsSchema, { signal }),
    emailUsage: (id: string, month: string | null, signal?: AbortSignal) =>
      client.get(fill(EMAIL_USAGE_ROUTE, { id }), emailUsageSchema, {
        query: month === null ? {} : { month },
        signal,
      }),
    suspend: (id: string, body: OrganizationSuspendInput) =>
      client.post(fill(ORGS.suspend, { id }), companySubscriptionSchema, body),
    unsuspend: (id: string) => client.post(fill(ORGS.unsuspend, { id }), companySubscriptionSchema),
    cancelAutoRenewal: (id: string) =>
      client.post(fill(ORGS.cancelAutoRenewal, { id }), organizationDetailSchema),
    changeSeats: (id: string, body: OrganizationSeatsInput) =>
      client.post(fill(ORGS.seats, { id }), companySubscriptionSchema, body),

    /* ------------------------------------------------------------- payments */

    organizationPayments: (id: string, query: PlatformListQuery, signal?: AbortSignal) =>
      client.get(fill(ORGS.payments, { id }), platformPaymentListResponseSchema, {
        query,
        signal,
      }),
    quote: (id: string, query: PaymentQuoteQuery, signal?: AbortSignal) =>
      client.get(fill(ORGS.paymentQuote, { id }), platformPaymentQuoteSchema, {
        query: { ...query },
        signal,
      }),
    recordPayment: (id: string, body: SubscriptionPaymentInput) =>
      client.post(fill(ORGS.payments, { id }), subscriptionPaymentSchema, body),
    cancelPayment: (id: string, paymentId: string, body: SubscriptionPaymentCancelInput) =>
      client.post(fill(ORGS.cancelPayment, { id, paymentId }), subscriptionPaymentSchema, body),
    payments: (query: PlatformListQuery, signal?: AbortSignal) =>
      client.get(PLATFORM_PAYMENT_ROUTES.list, platformPaymentListResponseSchema, {
        query,
        signal,
      }),
    due: (query: PlatformListQuery, signal?: AbortSignal) =>
      client.get(PLATFORM_PAYMENT_ROUTES.due, platformDueListResponseSchema, { query, signal }),
    /** The receipt PDF of one payment (`SUB-MMYY-NNNN.pdf`). */
    receiptPdf: (paymentId: string, fallbackName: string): Promise<DownloadedFile> =>
      client.download(fill(PLATFORM_PAYMENT_ROUTES.receipt, { paymentId }), fallbackName),

    /* ---------------------------------------------------------- login audit */

    loginAudit: (query: PlatformListQuery, signal?: AbortSignal) =>
      client.get(PLATFORM_LOGIN_AUDIT_ROUTES.list, platformLoginAuditListResponseSchema, {
        query,
        signal,
      }),
    loginAuditSummary: (source: LoginAuditSourceFilter, signal?: AbortSignal) =>
      client.get(PLATFORM_LOGIN_AUDIT_ROUTES.summary, platformLoginAuditSummarySchema, {
        query: { source },
        signal,
      }),
    securityAlerts: (signal?: AbortSignal) =>
      client.get(SECURITY_ALERTS_ROUTE, securityAlertsSchema, { signal }),
  };
}

export type PlatformApi = ReturnType<typeof createPlatformApi>;

/** The app's platform client (same origin `/api`). */
export const platformApi = createPlatformApi();
