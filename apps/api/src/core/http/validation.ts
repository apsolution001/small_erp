/**
 * Request and response validation with the shared zod schemas (no JSON Schema, no Ajv).
 *
 * - Requests: params / querystring / body / headers are parsed with `safeParse`; the handler
 *   receives the parsed OUTPUT (coerced numbers, defaults, trimmed strings). A failure throws
 *   `RequestValidationError`, which the error plugin turns into the contract error body.
 * - Responses: the handler's return value is parsed with the route's response schema before it is
 *   serialised. A mismatch is OUR bug, never the client's: it becomes a logged 500 and the broken
 *   body is never sent (it could leak fields the contract does not expose).
 *
 * `ZodTypeProvider` types `request.params/query/body` and the reply from the zod schemas. Every
 * route registers through `app.withTypeProvider<ZodTypeProvider>()` with its schemas from
 * `@erp/shared`.
 */
import type {
  FastifyPluginCallback,
  FastifySchemaCompiler,
  FastifySerializerCompiler,
  FastifyTypeProvider,
} from 'fastify';
import fp from 'fastify-plugin';
import type { z } from 'zod';

export interface ZodTypeProvider extends FastifyTypeProvider {
  readonly validator: this['schema'] extends z.ZodType ? z.output<this['schema']> : unknown;
  readonly serializer: this['schema'] extends z.ZodType ? z.input<this['schema']> : unknown;
}

/** The request part a schema validates, as Fastify names it. */
export type HttpPart = 'body' | 'querystring' | 'params' | 'headers';

export class RequestValidationError extends Error {
  override readonly name = 'RequestValidationError';
  readonly statusCode = 400;

  constructor(
    readonly httpPart: HttpPart,
    readonly issues: readonly z.core.$ZodIssue[],
  ) {
    super(`Request ${httpPart} does not match the contract`);
  }
}

export class ResponseValidationError extends Error {
  override readonly name = 'ResponseValidationError';
  readonly statusCode = 500;

  constructor(
    readonly route: string,
    readonly httpStatus: string,
    readonly issues: readonly z.core.$ZodIssue[],
  ) {
    super(`Response ${httpStatus} of ${route} does not match the contract`);
  }
}

/**
 * Duck-typed so a second zod copy in the dependency tree still counts. Every zod 4 schema has the
 * internal `_zod` marker and `safeParse`.
 */
export function isZodSchema(value: unknown): value is z.ZodType {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_zod' in value &&
    'safeParse' in value &&
    typeof value.safeParse === 'function'
  );
}

function asHttpPart(part: string | undefined): HttpPart {
  return part === 'body' || part === 'querystring' || part === 'params' || part === 'headers'
    ? part
    : 'body';
}

export const zodValidatorCompiler: FastifySchemaCompiler<unknown> = ({
  schema,
  method,
  url,
  httpPart,
}) => {
  if (!isZodSchema(schema)) {
    throw new Error(`${method} ${url}: the ${httpPart ?? 'request'} schema must be a zod schema`);
  }
  const part = asHttpPart(httpPart);
  return (data: unknown) => {
    // Fastify passes `null` for a missing body. The shared schema validates a missing
    // JSON body as `{}`, so an all-optional body accepts an empty request.
    const input = part === 'body' && (data === null || data === undefined) ? {} : data;
    const result = schema.safeParse(input);
    return result.success
      ? { value: result.data }
      : { error: new RequestValidationError(part, result.error.issues) };
  };
};

export const zodSerializerCompiler: FastifySerializerCompiler<unknown> = ({
  schema,
  method,
  url,
  httpStatus,
}) => {
  if (!isZodSchema(schema)) {
    throw new Error(`${method} ${url}: the response schema must be a zod schema`);
  }
  const route = `${method} ${url}`;
  return (data: unknown) => {
    const result = schema.safeParse(data);
    if (!result.success) {
      throw new ResponseValidationError(route, httpStatus ?? 'default', result.error.issues);
    }
    return JSON.stringify(result.data);
  };
};

const validationPlugin: FastifyPluginCallback = (app, _options, done) => {
  app.setValidatorCompiler(zodValidatorCompiler);
  app.setSerializerCompiler(zodSerializerCompiler);
  done();
};

export default fp(validationPlugin, { name: 'erp-validation', fastify: '5.x' });
