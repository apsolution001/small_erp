/**
 * The company logo (the logged-in user's own company; the API never takes a company id):
 *
 *   PUT    /settings/company/logo   → useUploadCompanyLogo   (masters.company.edit, multipart)
 *   DELETE /settings/company/logo   → useRemoveCompanyLogo   (masters.company.edit)
 *   GET    /settings/company/logo   → companyLogoUrl         (any signed-in user, an <img> source)
 *
 * The upload itself is the shared one (`components/image-upload/`). Both mutations put the
 * returned settings straight into the cache, so the View page shows the new `logoUpdatedAt` (and
 * with it the new image URL) without another request.
 */
import { companySettingsSchema, type CompanySettings } from '@erp/shared';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  imageUploadError,
  uploadImage,
  versionedImageUrl,
  type UploadOptions,
} from '@/components/image-upload/image-upload';
import { api } from '@/core/api/client';
import { sessionQueryKey } from '@/core/auth/session.api';
import { companySettingsKeys } from './company.api';

const LOGO_PATH = '/settings/company/logo';

/** The multipart field the API reads the file from. */
export const LOGO_FIELD = 'logo';

/** The logo's URL for an `<img>`, a new one after every upload. Null without a logo. */
export function companyLogoUrl(logoUpdatedAt: string | null, baseUrl?: string): string | null {
  return versionedImageUrl(LOGO_PATH, logoUpdatedAt, baseUrl);
}

/** Sends `file` as the company logo. Resolves with the saved settings; rejects with an `ApiError`. */
export function uploadCompanyLogo(file: File, options?: UploadOptions): Promise<CompanySettings> {
  return uploadImage(
    { path: LOGO_PATH, field: LOGO_FIELD, schema: companySettingsSchema },
    file,
    options,
  );
}

/** The message shown under Upload logo: the server's `logo` field error, else its general one. */
export function logoUploadError(error: unknown): string {
  return imageUploadError(error, LOGO_FIELD);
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
