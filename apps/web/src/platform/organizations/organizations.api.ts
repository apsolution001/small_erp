/**
 * Organizations of the master admin area: list config, query hooks and action mutations. Every
 * change refreshes all platform data (`refreshPlatformData`), because a payment, a suspension or a
 * seat change moves the dashboard, the due list and the organization's status at once.
 *
 * The organization is always in the URL path; nothing the browser sends picks another one.
 */
import {
  companySubscriptionSchema,
  organizationCreateResultSchema,
  organizationHealthSchema,
  organizationListQuerySchema,
  PLATFORM_ORGANIZATION_ROUTES,
  subscriptionStatusSchema,
  type OrganizationCreateInput,
  type OrganizationExtendInput,
  type SubscriptionPaymentInput,
} from '@erp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { platformApi, type PaymentQuoteQuery, type PlatformListQuery } from '../platform.api';
import { ONLINE_REFRESH_MS, platformKeys, refreshPlatformData } from '../platform-queries';

/**
 * Create organization and Extend (owner 2026-12-16), on the shared contract like every
 * `platformApi` call (response schema named, so answers are typed and checked in dev and tests).
 */
export const organizationWriteApi = {
  /** 201 with the Admin's temporary password: shown once, never cached (`gcTime: 0` below). */
  create: (body: OrganizationCreateInput) =>
    api.post(PLATFORM_ORGANIZATION_ROUTES.create, organizationCreateResultSchema, body),
  extend: (id: string, body: OrganizationExtendInput) =>
    api.post(
      PLATFORM_ORGANIZATION_ROUTES.extend.replace(':id', encodeURIComponent(id)),
      companySubscriptionSchema,
      body,
    ),
};

type OrganizationSort = NonNullable<ReturnType<typeof organizationListQuerySchema.parse>['sort']>;

/** Sortable columns from the shared list query; the status filter is the subscription status. */
export const ORGANIZATION_LIST: ListConfig<OrganizationSort> = {
  sortable: organizationListQuerySchema.shape.sort.unwrap().options,
  filters: {
    status: subscriptionStatusSchema.options,
    health: organizationHealthSchema.options,
  },
};

export function useOrganizations(query: PlatformListQuery) {
  return useQuery({
    queryKey: platformKeys.organizationList(query),
    queryFn: ({ signal }) => platformApi.organizations(query, signal),
    placeholderData: keepPreviousData,
  });
}

/** One organization (details, subscription, users, record counts, payments). */
export function useOrganization(id: string | null) {
  return useQuery({
    queryKey: platformKeys.organization(id ?? ''),
    queryFn: ({ signal }) => platformApi.organization(id ?? '', signal),
    enabled: id !== null,
  });
}

export function useOrganizationAudit(id: string, query: PlatformListQuery) {
  return useQuery({
    queryKey: platformKeys.audit(id, query),
    queryFn: ({ signal }) => platformApi.audit(id, query, signal),
    placeholderData: keepPreviousData,
  });
}

/** Emails sent for the organization; `month` null = this month. */
export function useOrganizationEmailUsage(id: string, month: string | null) {
  return useQuery({
    queryKey: platformKeys.emailUsage(id, month),
    queryFn: ({ signal }) => platformApi.emailUsage(id, month, signal),
    placeholderData: keepPreviousData,
  });
}

/** Who is logged in now; refreshed every minute while the page is on screen. */
export function useOrganizationSessions(id: string) {
  return useQuery({
    queryKey: platformKeys.sessions(id),
    queryFn: ({ signal }) => platformApi.sessions(id, signal),
    refetchInterval: ONLINE_REFRESH_MS,
  });
}

/** A mutation of one organization that refreshes every platform screen when it succeeds. */
function useOrganizationMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

export function useSuspendOrganization(id: string) {
  return useOrganizationMutation((reason: string) => platformApi.suspend(id, { reason }));
}

/** Stops Razorpay charging the organization by itself. */
export function useCancelOrganizationAutoRenewal(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => platformApi.cancelAutoRenewal(id),
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

export function useUnsuspendOrganization(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => platformApi.unsuspend(id),
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

/**
 * Creates an organization with a free period. The answer (with the temporary password) lives only
 * in this mutation's state while the page shows it: `gcTime: 0` drops it from the cache as soon as
 * the page unmounts.
 */
export function useCreateOrganization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: OrganizationCreateInput) => organizationWriteApi.create(body),
    gcTime: 0,
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

/** Moves the end of a trial or free period (with a reason). */
export function useExtendPeriod(id: string) {
  return useOrganizationMutation((body: OrganizationExtendInput) =>
    organizationWriteApi.extend(id, body),
  );
}

export function useChangeSeats(id: string) {
  return useOrganizationMutation((seats: string) => platformApi.changeSeats(id, { seats }));
}

export function useRecordPayment(id: string) {
  return useOrganizationMutation((body: SubscriptionPaymentInput) =>
    platformApi.recordPayment(id, body),
  );
}

export function useCancelPayment(id: string) {
  return useOrganizationMutation(({ paymentId, reason }: { paymentId: string; reason: string }) =>
    platformApi.cancelPayment(id, paymentId, { reason }),
  );
}

/** One organization's payments (full history, paged; the detail answer holds only the latest). */
export function useOrganizationPayments(id: string, query: PlatformListQuery) {
  return useQuery({
    queryKey: platformKeys.organizationPayments(id, query),
    queryFn: ({ signal }) => platformApi.organizationPayments(id, query, signal),
    placeholderData: keepPreviousData,
  });
}

const WHOLE_NUMBER = /^\d{1,4}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The amount a payment should be, from the API's billing rules (same rules and refusals as
 * recording it). Asked only once the input looks complete (whole seats and months, a full date
 * or none), so half-typed values do not flash errors; the API still validates everything.
 */
export function usePaymentQuote(id: string, query: PaymentQuoteQuery) {
  const ready =
    WHOLE_NUMBER.test(query.seats) &&
    Number(query.seats) >= 1 &&
    WHOLE_NUMBER.test(query.months) &&
    (query.receivedOn === '' || ISO_DATE.test(query.receivedOn));
  return useQuery({
    queryKey: platformKeys.quote(id, query),
    queryFn: ({ signal }) => platformApi.quote(id, query, signal),
    enabled: ready,
    // A quote depends on today and the organization's paid period: never reuse an old one.
    staleTime: 0,
  });
}
