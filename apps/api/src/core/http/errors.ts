/**
 * One error shape for every failure: `{ error: { code, message, details? } }` (contracts
 * `apiErrorBodySchema`), with the status from `API_ERROR_STATUS[code]`.:
 *
 * - invalid path params → 404 `not_found` (an unknown id format is "not found", not "bad input")
 * - invalid query / body → 400 `validation_failed` with `details.fields`, or the field's own code
 *   when a shared-schema refinement carries `params.errorCode`
 * - `AppError` → its code; rate limit → 429 `rate_limited`; unknown route → 404 `not_found`
 * - a PostgreSQL error a user can cause (a duplicate the feature did not map to a field, a missing
 *   or still-used linked record, a value out of range) → a clear 4xx, never a 500
 * - anything else → 500 `internal_error`, logged with the stack; the client never sees internals
 *   (development adds `details.debug` with the error message to speed up local debugging).
 */
import { API_ERROR_STATUS, type ApiErrorCode } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import type { z } from 'zod';
import { PG_CODES, pgErrorOf } from '../../db/pg-errors.js';
import { AppError } from './app-error.js';
import { RequestValidationError, ResponseValidationError } from './validation.js';

export interface ErrorPluginOptions {
  /** Adds `details.debug` (the error message) to 500 responses. Never on in production. */
  exposeDebugDetails: boolean;
}

export const NOT_FOUND_ROUTE_MESSAGE = 'The requested item was not found.';
const INVALID_JSON_MESSAGE = 'The request body is not valid JSON.';

function isApiErrorCode(code: string): code is ApiErrorCode {
  return Object.hasOwn(API_ERROR_STATUS, code);
}

/** Zod issues → `validation_failed` (or the refinement's own code). */
export function validationAppError(issues: readonly z.core.$ZodIssue[]): AppError {
  const fields = issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
  for (const issue of issues) {
    if (issue.code !== 'custom') continue;
    const errorCode: unknown = issue.params?.errorCode;
    if (typeof errorCode === 'string' && isApiErrorCode(errorCode)) {
      return new AppError(errorCode, issue.message, { fields });
    }
  }
  return new AppError('validation_failed', undefined, { fields });
}

function errorCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

function statusCodeOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return undefined;
  const status = error.statusCode;
  return typeof status === 'number' && status >= 400 && status <= 599 ? status : undefined;
}

/** Errors raised by Fastify itself and its plugins, by their stable `code`. */
function fastifyCodeError(code: string): AppError | undefined {
  switch (code) {
    case 'FST_ERR_CTP_INVALID_JSON_BODY':
    case 'FST_ERR_CTP_EMPTY_JSON_BODY':
      return new AppError('validation_failed', INVALID_JSON_MESSAGE);
    case 'FST_ERR_CTP_BODY_TOO_LARGE':
      return new AppError('validation_failed', 'The request is too large.');
    case 'FST_ERR_CTP_INVALID_MEDIA_TYPE':
    case 'FST_ERR_CTP_INVALID_CONTENT_LENGTH':
      return new AppError('validation_failed', 'This request format is not supported.');
    default:
      return undefined;
  }
}

/** Any other 4xx/5xx status set by Fastify or a plugin, by status. */
function statusError(status: number): AppError {
  const byStatus: Partial<Record<number, ApiErrorCode>> = {
    401: 'unauthorized',
    403: 'forbidden',
    404: 'not_found',
    409: 'conflict',
    429: 'rate_limited',
    503: 'service_unavailable',
  };
  const code = byStatus[status] ?? (status < 500 ? 'validation_failed' : 'internal_error');
  return new AppError(code);
}

/**
 * Database errors a user's input can cause. Features map their own unique keys to field errors
 * first; this is the safety net for everything else. Unknown SQLSTATEs stay 500 (our bug).
 */
export function databaseAppError(error: unknown): AppError | undefined {
  const found = pgErrorOf(error);
  if (!found) return undefined;
  switch (found.code) {
    case PG_CODES.uniqueViolation:
      return new AppError('conflict', 'This value is already used. Change it and try again.');
    case PG_CODES.foreignKeyViolation:
      return found.detail?.includes('is still referenced')
        ? new AppError(
            'not_allowed',
            'This record is used elsewhere, so it cannot be removed. Deactivate it instead.',
          )
        : new AppError(
            'validation_failed',
            'A linked record was not found. It may have been removed; choose it again.',
          );
    case PG_CODES.notNullViolation:
    case PG_CODES.checkViolation:
    case PG_CODES.stringTooLong:
    case PG_CODES.numericOutOfRange:
    case PG_CODES.invalidDatetime:
    case PG_CODES.datetimeOutOfRange:
    case PG_CODES.invalidText:
      return new AppError(
        'validation_failed',
        'A value is not valid. Check the form and try again.',
      );
    case PG_CODES.serializationFailure:
    case PG_CODES.deadlockDetected:
      return new AppError('conflict', 'Someone else saved at the same moment. Try again.');
    default:
      return undefined;
  }
}

export interface ClassifiedError {
  appError: AppError;
  /** True when the failure is ours (5xx): log it with the stack. */
  isServerFault: boolean;
}

/** Maps any thrown value to the AppError the client receives. Pure, so it is unit-testable. */
export function classifyError(error: unknown): ClassifiedError {
  if (error instanceof AppError) {
    return { appError: error, isServerFault: error.statusCode >= 500 };
  }
  if (error instanceof RequestValidationError) {
    const appError =
      error.httpPart === 'params' ? new AppError('not_found') : validationAppError(error.issues);
    return { appError, isServerFault: false };
  }
  if (error instanceof ResponseValidationError) {
    return { appError: new AppError('internal_error'), isServerFault: true };
  }
  const fromDatabase = databaseAppError(error);
  if (fromDatabase) {
    return { appError: fromDatabase, isServerFault: false };
  }
  const code = errorCodeOf(error);
  const byCode = code === undefined ? undefined : fastifyCodeError(code);
  if (byCode) {
    return { appError: byCode, isServerFault: false };
  }
  const status = statusCodeOf(error);
  if (status !== undefined && status < 500) {
    return { appError: statusError(status), isServerFault: false };
  }
  return { appError: statusError(status ?? 500), isServerFault: true };
}

const errorsPlugin: FastifyPluginCallback<ErrorPluginOptions> = (app, options, done) => {
  app.setErrorHandler((error: unknown, request, reply) => {
    const { appError, isServerFault } = classifyError(error);
    if (isServerFault) {
      const issues = error instanceof ResponseValidationError ? error.issues : undefined;
      request.log.error({ err: error, issues }, 'request failed');
    } else {
      request.log.info(
        { code: appError.code, status: appError.statusCode, pgCode: pgErrorOf(error)?.code },
        'request rejected',
      );
    }
    let body = appError.toBody();
    if (isServerFault && options.exposeDebugDetails && error instanceof Error) {
      body = { error: { ...body.error, details: { ...body.error.details, debug: error.message } } };
    }
    return reply.code(appError.statusCode).type('application/json; charset=utf-8').send(body);
  });

  // Unknown URLs count against the rate limit too, so scanners cannot probe for free.
  app.setNotFoundHandler({ preHandler: app.rateLimit() }, (_request, reply) => {
    const appError = new AppError('not_found', NOT_FOUND_ROUTE_MESSAGE);
    return reply.code(appError.statusCode).send(appError.toBody());
  });
  done();
};

export default fp(errorsPlugin, {
  name: 'erp-errors',
  fastify: '5.x',
  dependencies: ['erp-rate-limit'],
});
