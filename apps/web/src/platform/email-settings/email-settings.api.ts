/**
 * Email (SMTP) settings of the master admin: the query and the two mutations, on the shared
 * contract (`@erp/shared` platform/platform-email-settings.ts). Like `organizationWriteApi`, the
 * calls name their response schema, so answers are typed and checked in dev and tests.
 *
 * The password is write-only: the answer never holds it, only `passwordSet`. A test email that the
 * server refused is a normal answer (`ok: false` + message), not an error.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import {
  PLATFORM_EMAIL_SETTINGS_ROUTES,
  platformEmailSettingsSchema,
  platformEmailTestResultSchema,
  type PlatformEmailSettingsInput,
  type PlatformEmailTestInput,
} from '@erp/shared';

/** Under `['platform', …]`, so `refreshPlatformData` and logout clear it with the rest. */
export const emailSettingsKey = ['platform', 'email-settings'] as const;

export const emailSettingsApi = {
  get: (signal?: AbortSignal) =>
    api.get(PLATFORM_EMAIL_SETTINGS_ROUTES.settings, platformEmailSettingsSchema, { signal }),
  save: (body: PlatformEmailSettingsInput) =>
    api.put(PLATFORM_EMAIL_SETTINGS_ROUTES.settings, platformEmailSettingsSchema, body),
  sendTest: (body: PlatformEmailTestInput) =>
    api.post(PLATFORM_EMAIL_SETTINGS_ROUTES.test, platformEmailTestResultSchema, body),
};

export function useEmailSettings() {
  return useQuery({
    queryKey: emailSettingsKey,
    queryFn: ({ signal }) => emailSettingsApi.get(signal),
  });
}

/** Saves; the answer (without the password) becomes the cached settings at once. */
export function useSaveEmailSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: emailSettingsApi.save,
    onSuccess: (saved) => {
      queryClient.setQueryData(emailSettingsKey, saved);
    },
  });
}

export function useSendTestEmail() {
  return useMutation({ mutationFn: emailSettingsApi.sendTest });
}
