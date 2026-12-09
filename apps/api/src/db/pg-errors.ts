/**
 * PostgreSQL error inspection. Drizzle wraps driver errors (`DrizzleQueryError` with the
 * postgres.js `PostgresError` as `cause`), so every helper walks the cause chain.
 *
 * Features turn their own unique keys into field errors (`uniqueViolationOf`); the error plugin
 * translates whatever is left into a clear 4xx (core/http/errors.ts), so a user mistake never
 * becomes a 500.
 */

/** SQLSTATE codes the API reacts to. */
export const PG_CODES = {
  uniqueViolation: '23505',
  foreignKeyViolation: '23503',
  notNullViolation: '23502',
  checkViolation: '23514',
  stringTooLong: '22001',
  numericOutOfRange: '22003',
  invalidDatetime: '22007',
  datetimeOutOfRange: '22008',
  invalidText: '22P02',
  serializationFailure: '40001',
  deadlockDetected: '40P01',
} as const;

export interface PgErrorInfo {
  code: string;
  /** Constraint or unique index name, when Postgres reports one. */
  constraint: string | undefined;
  /** Postgres `detail` text (internal: log it, never send it to the browser). */
  detail: string | undefined;
}

const MAX_CAUSE_DEPTH = 5;

function asPgError(value: unknown): PgErrorInfo | null {
  if (typeof value !== 'object' || value === null || !('code' in value)) return null;
  const { code } = value;
  // SQLSTATE: exactly five characters, digits and upper-case letters.
  if (typeof code !== 'string' || !/^[0-9A-Z]{5}$/.test(code)) return null;
  const constraint =
    'constraint_name' in value && typeof value.constraint_name === 'string'
      ? value.constraint_name
      : undefined;
  const detail = 'detail' in value && typeof value.detail === 'string' ? value.detail : undefined;
  return { code, constraint, detail };
}

/** The first PostgreSQL error in `error`'s cause chain, or null. */
export function pgErrorOf(error: unknown): PgErrorInfo | null {
  let current: unknown = error;
  for (
    let depth = 0;
    current !== null && current !== undefined && depth < MAX_CAUSE_DEPTH;
    depth += 1
  ) {
    const found = asPgError(current);
    if (found) return found;
    current = typeof current === 'object' && 'cause' in current ? current.cause : undefined;
  }
  return null;
}

/** True when `error` (or one of its causes) is a unique violation of `constraint`. */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  const found = pgErrorOf(error);
  return found?.code === PG_CODES.uniqueViolation && found.constraint === constraint;
}
