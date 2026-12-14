/** The signed-in user's own profile (`GET /api/me/profile`), read-only. */
import { ME_ROUTES, myProfileSchema } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';

export const ACCOUNT_PATHS = {
  profile: '/account/profile',
  security: '/account/security',
} as const;

export const myProfileQueryKey = ['me', 'profile'] as const;

export function useMyProfile() {
  return useQuery({
    queryKey: myProfileQueryKey,
    queryFn: ({ signal }) => api.get(ME_ROUTES.profile, myProfileSchema, { signal }),
  });
}
