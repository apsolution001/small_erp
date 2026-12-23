/**
 * Typed fetch wrapper. Every call names the response schema from `@erp/shared`, so the result is
 * typed and (in dev and tests) checked against the shared contract:
 *
 *   const health = await api.get('/health', healthResponseSchema);
 *   const item = await api.post('/items', itemSchema, { name: 'Steel Rod' });
 *
 * Paths are relative to `/api`. Feature hooks (`<feature>.api.ts`) wrap these calls in TanStack
 * Query; screens never call `fetch` directly.
 */
import { API_BASE_PATH, API_ERROR_MESSAGES } from '@erp/shared';
import type { z } from 'zod';
import { ApiError, apiErrorFromResponse } from './api-error';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Query = Record<string, string | number | boolean | null | undefined>;

export interface ApiClientOptions {
  /** `/api` in the browser; an absolute URL in tests. */
  baseUrl?: string;
  /** Parse responses with the shared schema (default: on in dev and tests). */
  validateResponses?: boolean;
  fetch?: typeof fetch;
}

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
}

function queryString(query: Query | undefined): string {
  if (!query) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

/**
 * The file name of a `Content-Disposition` header (`filename*=UTF-8''…` first, then
 * `filename="…"`), reduced to a safe base name; `fallback` when missing or unusable.
 */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (header === null) return fallback;
  let name: string | null = null;
  const extended = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (extended?.[1] !== undefined) {
    try {
      name = decodeURIComponent(extended[1].trim());
    } catch {
      name = null;
    }
  }
  if (name === null) {
    const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header);
    name = (plain?.[1] ?? plain?.[2])?.trim() ?? null;
  }
  // Never let a server value pick a folder: keep the last path segment, drop control characters.
  const safe = name?.split(/[\\/]/).pop()?.replace(CONTROL_CHARACTERS, '').trim() ?? '';
  return safe === '' || safe === '.' || safe === '..' ? fallback : safe;
}

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = options.baseUrl ?? API_BASE_PATH;
  const validate = options.validateResponses ?? import.meta.env.DEV;
  const doFetch =
    options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  /** Sends the request; a failed fetch or a non-2xx answer becomes an `ApiError`. */
  async function send(
    method: Method,
    path: string,
    opts: RequestOptions,
    accept: string,
  ): Promise<Response> {
    const headers: Record<string, string> = { accept };
    const init: RequestInit = {
      method,
      credentials: 'same-origin',
      signal: opts.signal ?? null,
      headers,
    };
    if (opts.body !== undefined) {
      init.body = JSON.stringify(opts.body);
      headers['content-type'] = 'application/json';
    }

    let response: Response;
    try {
      response = await doFetch(`${baseUrl}${path}${queryString(opts.query)}`, init);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new ApiError(0, 'network_error', 'You are offline. Check your internet connection.');
    }
    if (!response.ok) throw await apiErrorFromResponse(response);
    return response;
  }

  async function request<S extends z.ZodType>(
    method: Method,
    path: string,
    schema: S,
    opts: RequestOptions = {},
  ): Promise<z.output<S>> {
    const response = await send(method, path, opts, 'application/json');

    const data: unknown = response.status === 204 ? undefined : await response.json();
    if (!validate) return data as z.output<S>;
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      console.error(`[api] ${method} ${path}: response does not match the schema`, parsed.error);
      throw new ApiError(response.status, 'invalid_response', API_ERROR_MESSAGES.internal_error);
    }
    return parsed.data;
  }

  return {
    baseUrl,
    get: <S extends z.ZodType>(path: string, schema: S, opts?: Omit<RequestOptions, 'body'>) =>
      request('GET', path, schema, opts),
    post: <S extends z.ZodType>(path: string, schema: S, body?: unknown, opts?: RequestOptions) =>
      request('POST', path, schema, { ...opts, body }),
    patch: <S extends z.ZodType>(path: string, schema: S, body?: unknown, opts?: RequestOptions) =>
      request('PATCH', path, schema, { ...opts, body }),
    /** Replaces a whole resource (the user's dashboard layout). */
    put: <S extends z.ZodType>(path: string, schema: S, body?: unknown, opts?: RequestOptions) =>
      request('PUT', path, schema, { ...opts, body }),
    delete: <S extends z.ZodType>(path: string, schema: S, opts?: RequestOptions) =>
      request('DELETE', path, schema, opts),
    /**
     * `GET` of a file (Excel export): the body as a Blob and the file name from
     * `Content-Disposition` (else `fallbackName`). Errors are the usual `ApiError`.
     */
    download: async (
      path: string,
      fallbackName: string,
      opts: Omit<RequestOptions, 'body'> = {},
    ): Promise<DownloadedFile> => {
      const response = await send('GET', path, opts, '*/*');
      return {
        blob: await response.blob(),
        filename: filenameFromDisposition(
          response.headers.get('content-disposition'),
          fallbackName,
        ),
      };
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** The app's client (same origin `/api`; the Vite proxy forwards it to the API in dev). */
export const api = createApiClient();
