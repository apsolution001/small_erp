/**
 * One stored image of a record (the company logo, an item's photo), kept by the API behind
 * `PUT` (multipart) / `DELETE` / `GET <path>`:
 *
 *   uploadImage({ path, field, schema }, file)   sends the file, answers the saved record
 *   versionedImageUrl(path, updatedAt)           the `<img>` source
 *   imageUploadError(error, field)               the message under the Upload button
 *
 * The shared api client sends JSON only, so the upload is a small `fetch` with `FormData` here,
 * with the same credentials and the same error parsing (`apiErrorFromResponse`) as the client.
 */
import { API_BASE_PATH, API_ERROR_MESSAGES } from '@erp/shared';
import type { z } from 'zod';
import { ApiError, apiErrorFromResponse } from '@/core/api/api-error';
import { serverFormErrors } from '@/core/forms/server-errors';

/** What the file picker offers (the API checks the file's bytes, not this list). */
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp';

/** The API's rule for every stored image, shown next to the Upload button. */
export const IMAGE_RULE_HINT = 'PNG, JPEG or WebP, up to 1 MB.';

const IMAGE_MAX_BYTES = 1024 * 1024;

/**
 * Why a chosen file cannot be an image of ours, or null. Only for a file that is sent later (a new
 * item's photo), so the user hears it at once; the API checks every upload itself.
 */
export function imageFileProblem(file: Pick<File, 'size' | 'type'>): string | null {
  const isUsable =
    IMAGE_ACCEPT.split(',').includes(file.type) && file.size > 0 && file.size <= IMAGE_MAX_BYTES;
  return isUsable ? null : `Choose another file: ${IMAGE_RULE_HINT}`;
}

/**
 * The image URL for an `<img>`; `?v=<updatedAt>` makes a new upload a new URL, so the browser's
 * cache never shows the old image. Null when there is no image.
 */
export function versionedImageUrl(
  path: string,
  updatedAt: string | null,
  baseUrl: string = API_BASE_PATH,
): string | null {
  if (updatedAt === null) return null;
  return `${baseUrl}${path}?v=${encodeURIComponent(updatedAt)}`;
}

export interface UploadOptions {
  /** `/api` in the browser; an absolute URL in tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

export interface ImageUploadTarget<TSaved> {
  /** API path below `/api`. */
  readonly path: string;
  /** The multipart field the API reads the file from. */
  readonly field: string;
  /** The record the API answers with. */
  readonly schema: z.ZodType<TSaved>;
}

/**
 * Sends `file`. Resolves with the saved record; rejects with an `ApiError` (the server's
 * `validation_failed` on the field, `forbidden`, offline …) like every api client call.
 */
export async function uploadImage<TSaved>(
  target: ImageUploadTarget<TSaved>,
  file: File,
  options: UploadOptions = {},
): Promise<TSaved> {
  const baseUrl = options.baseUrl ?? API_BASE_PATH;
  const doFetch =
    options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const body = new FormData();
  body.append(target.field, file, file.name);

  let response: Response;
  try {
    // No content-type header: the browser sets multipart/form-data with its boundary.
    response = await doFetch(`${baseUrl}${target.path}`, {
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
  const parsed = target.schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(response.status, 'invalid_response', API_ERROR_MESSAGES.internal_error);
  }
  return parsed.data;
}

/** The message shown under the Upload button: the server's field error, else its general one. */
export function imageUploadError(error: unknown, field: string): string {
  const errors = serverFormErrors(error, { fields: [field] });
  return errors.fields[field] ?? errors.form ?? '';
}
