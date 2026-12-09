/**
 * Typed error for every failed API call. `code` comes from the shared error shape
 * (`{ error: { code, message, details? } }`); network failures use `network_error`.
 */
import { apiErrorBodySchema, API_ERROR_MESSAGES, type ApiErrorCode } from '@erp/shared';

export type ClientErrorCode = ApiErrorCode | 'network_error' | 'invalid_response';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ClientErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    status: number,
    code: ClientErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isNetwork(): boolean {
    return this.code === 'network_error';
  }

  /** Errors the user cannot fix by retrying the same request (4xx). */
  get isClientError(): boolean {
    return this.status >= 400 && this.status < 500;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Builds an ApiError from a non-2xx response, falling back to a generic message. */
export async function apiErrorFromResponse(response: Response): Promise<ApiError> {
  const payload: unknown = await response.json().catch(() => null);
  const parsed = apiErrorBodySchema.safeParse(payload);
  if (parsed.success) {
    const { code, message, details } = parsed.data.error;
    return new ApiError(response.status, code, message, details);
  }
  return new ApiError(
    response.status,
    response.status >= 500 ? 'internal_error' : 'invalid_response',
    API_ERROR_MESSAGES.internal_error,
  );
}
