/**
 * The company logo (the logged-in user's own company; the API never takes a company id):
 *
 *   PUT    /settings/company/logo   → useUploadCompanyLogo   (masters.company.edit, multipart)
 *   DELETE /settings/company/logo   → useRemoveCompanyLogo   (masters.company.edit)
 *   GET    /settings/company/logo   → companyLogoUrl         (any signed-in user, an <img> source)
 *
 * The shared api client sends JSON only, so the upload is a small `fetch` with `FormData` here,
 * with the same credentials and the same error parsing (`apiErrorFromResponse`) as the client.
 * Both mutations put the returned settings straight into the cache, so the View page shows the
 * new `logoUpdatedAt` (and with it the new image URL) without another request.
 */
import {
  API_BASE_PATH,
  API_ERROR_MESSAGES,
  companySettingsSchema,
  type CompanySettings,
} from '@erp/shared';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ApiError, apiErrorFromResponse } from '@/core/api/api-error';
import { api } from '@/core/api/client';
import { sessionQueryKey } from '@/core/auth/session.api';
import { serverFormErrors } from '@/core/forms/server-errors';
import { companySettingsKeys } from './company.api';

const LOGO_PATH = '/settings/company/logo';

/** The multipart field the API reads the file from. */
export const LOGO_FIELD = 'logo';

/** What the file picker offers (the API checks the file's bytes, not this list). */
export const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp';

/**
 * The image URL for an `<img>`; `?v=<logoUpdatedAt>` makes a new upload a new URL, so the
 * browser's 5-minute cache never shows the old logo. Null when the company has no logo.
 */
export function companyLogoUrl(
  logoUpdatedAt: string | null,
  baseUrl: string = API_BASE_PATH,
): string | null {
  if (logoUpdatedAt === null) return null;
  return `${baseUrl}${LOGO_PATH}?v=${encodeURIComponent(logoUpdatedAt)}`;
}

export interface UploadOptions {
  /** `/api` in the browser; an absolute URL in tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Sends `file` as the company logo. Resolves with the saved settings; rejects with an `ApiError`
 * (the server's `validation_failed` on `logo`, `forbidden`, offline …) like every api client call.
 */
export async function uploadCompanyLogo(
  file: File,
  options: UploadOptions = {},
): Promise<CompanySettings> {
  const baseUrl = options.baseUrl ?? API_BASE_PATH;
  const doFetch =
    options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const body = new FormData();
  body.append(LOGO_FIELD, file, file.name);

  let response: Response;
  try {
    // No content-type header: the browser sets multipart/form-data with its boundary.
    response = await doFetch(`${baseUrl}${LOGO_PATH}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      body,
      signal: options.signal ?? null,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'network_error', 'You are offline. Check your internet connection.');
  }
  if (!response.ok) throw await apiErrorFromResponse(response);

  const payload: unknown = await response.json().catch(() => null);
  const parsed = companySettingsSchema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(response.status, 'invalid_response', API_ERROR_MESSAGES.internal_error);
  }
  return parsed.data;
}

/** The message shown under Upload logo: the server's `logo` field error, else its general one. */
export function logoUploadError(error: unknown): string {
  const errors = serverFormErrors(error, { fields: [LOGO_FIELD] });
  return errors.fields[LOGO_FIELD] ?? errors.form ?? '';
}

/**
 * After an upload or removal: the returned settings replace the cached ones, and the session is
 * re-read, because the sidebar shows the logo from the session's `company.logoUpdatedAt`.
 */
export function afterCompanyLogoChange(queryClient: QueryClient, saved: CompanySettings): void {
  queryClient.setQueryData(companySettingsKeys.detail, saved);
  void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
}

export function useUploadCompanyLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadCompanyLogo(file),
    onSuccess: (saved) => {
      afterCompanyLogoChange(queryClient, saved);
    },
  });
}

export function useRemoveCompanyLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete(LOGO_PATH, companySettingsSchema),
    onSuccess: (saved) => {
      afterCompanyLogoChange(queryClient, saved);
    },
  });
}
