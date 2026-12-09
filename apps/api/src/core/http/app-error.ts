/**
 * The API's one error type. Throw it from any handler, hook or service and the error plugin
 * turns it into the contract error body `{ error: { code, message, details? } }` with the HTTP
 * status from `API_ERROR_STATUS[code]`:
 *
 *   throw new AppError('not_found');
 *   throw new AppError('limit_parts_per_project', customText, { limit, current });
 *
 * `message` defaults to the contract's user-facing text for the code; pass a more specific text
 * when the spec defines one (CONVENTIONS §7). Never put internal detail in `message` or `details`:
 * both are sent to the browser.
 */
import {
  API_ERROR_MESSAGES,
  API_ERROR_STATUS,
  type ApiErrorBody,
  type ApiErrorCode,
} from '@erp/shared';

export class AppError extends Error {
  override readonly name = 'AppError';
  readonly code: ApiErrorCode;
  readonly statusCode: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: ApiErrorCode,
    message?: string,
    details?: Record<string, unknown>,
    options?: { cause?: unknown },
  ) {
    super(message ?? API_ERROR_MESSAGES[code], options);
    this.code = code;
    this.statusCode = API_ERROR_STATUS[code];
    this.details = details;
  }

  toBody(): ApiErrorBody {
    return errorBody(this.code, this.message, this.details);
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** Builds the contract error body. Omits `details` when there are none. */
export function errorBody(
  code: ApiErrorCode,
  message: string = API_ERROR_MESSAGES[code],
  details?: Record<string, unknown>,
): ApiErrorBody {
  return { error: { code, message, ...(details ? { details } : {}) } };
}
