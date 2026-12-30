/**
 * What the Cipherverse team does to one user of an organization (contract
 * `platform/platform-organization-users.ts`). Every action refreshes all platform data: the users
 * list, the seats in use and the audit card change with it.
 */
import { issuedPasswordSchema, PLATFORM_ORGANIZATION_USER_ROUTES } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/core/api/client';
import type { UserAccessAction } from '../components/UserAccessMenu';
import { refreshPlatformData } from '../platform-queries';

const noContent = z.undefined();

function pathOf(
  route: keyof typeof PLATFORM_ORGANIZATION_USER_ROUTES,
  organizationId: string,
  userId: string,
): string {
  return PLATFORM_ORGANIZATION_USER_ROUTES[route]
    .replace(':id', encodeURIComponent(organizationId))
    .replace(':userId', encodeURIComponent(userId));
}

export function useOrganizationUserAction(organizationId: string, userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: UserAccessAction) =>
      api.post(pathOf(action, organizationId, userId), noContent),
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

/** The new password lives only in this mutation's state: gone with the next action or page. */
export function useResetOrganizationUserPassword(organizationId: string, userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post(pathOf('resetPassword', organizationId, userId), issuedPasswordSchema),
    gcTime: 0,
    onSuccess: () => refreshPlatformData(queryClient),
  });
}
