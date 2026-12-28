/**
 * Excel import of a master or Opening Stock (contract `@erp/shared` imports/excel-import.ts):
 *
 *   GET  /imports/<path>/template   → useImportTemplate   (the .xlsx template, saved by the browser)
 *   POST /imports/<path>/preview    → usePreviewImport    (multipart `file`; validates, writes nothing)
 *   POST /imports/<path>            → useCommitImport     (multipart `file`; all rows or none)
 *
 * The shared api client sends JSON only, so the uploads are a small `fetch` with `FormData` (same
 * credentials and error parsing as the client, like the company logo upload). The import sends the
 * SAME file again: the server keeps no upload between the two steps and validates it again.
 */
import {
  API_BASE_PATH,
  API_ERROR_MESSAGES,
  IMPORT_FILE_FIELD,
  IMPORT_TARGET_DEFINITIONS,
  importPath,
  importPreviewSchema,
  importResultSchema,
  type ImportPreview,
  type ImportResult,
  type ImportTarget,
} from '@erp/shared';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { z } from 'zod';
import { ApiError, apiErrorFromResponse } from '@/core/api/api-error';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { DASHBOARD_WIDGETS_KEY, INVENTORY_KEY } from '@/core/api/shared-query-keys';

/** What the file picker offers (the API checks the file's content, not this). */
export const IMPORT_ACCEPT =
  '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface UploadOptions {
  /** `/api` in the browser; an absolute URL in tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

async function postFile<S extends z.ZodType>(
  path: string,
  file: File,
  schema: S,
  options: UploadOptions,
): Promise<z.output<S>> {
  const baseUrl = options.baseUrl ?? API_BASE_PATH;
  const doFetch =
    options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const body = new FormData();
  body.append(IMPORT_FILE_FIELD, file, file.name);

  let response: Response;
  try {
    // No content-type header: the browser sets multipart/form-data with its boundary.
    response = await doFetch(`${baseUrl}${path}`, {
      method: 'POST',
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
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(response.status, 'invalid_response', API_ERROR_MESSAGES.internal_error);
  }
  return parsed.data;
}

export function previewImport(
  target: ImportTarget,
  file: File,
  options: UploadOptions = {},
): Promise<ImportPreview> {
  return postFile(`${importPath(target)}/preview`, file, importPreviewSchema, options);
}

export function commitImport(
  target: ImportTarget,
  file: File,
  options: UploadOptions = {},
): Promise<ImportResult> {
  return postFile(importPath(target), file, importResultSchema, options);
}

export function useImportTemplate(target: ImportTarget) {
  return useMutation({
    mutationFn: async () => {
      const file = await api.download(
        `${importPath(target)}/template`,
        IMPORT_TARGET_DEFINITIONS[target].fileName,
      );
      saveFile(file);
    },
  });
}

export function usePreviewImport(target: ImportTarget) {
  return useMutation({ mutationFn: (file: File) => previewImport(target, file) });
}

/**
 * The import; on success every cache under `invalidate` (the list, its dropdowns) refreshes, plus
 * the stock and the dashboard's figures: opening stock changes them, and so do new items with a
 * reorder level (low stock).
 */
export function useCommitImport(target: ImportTarget, invalidate: QueryKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => commitImport(target, file),
    onSuccess: () => {
      for (const queryKey of [invalidate, INVENTORY_KEY, DASHBOARD_WIDGETS_KEY]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}
