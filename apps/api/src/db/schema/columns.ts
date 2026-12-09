/**
 * Column helpers shared by every table, so ids and timestamps look the same everywhere.
 *
 * - Ids are `uuid`. The database fills them (`gen_random_uuid()`) when the insert leaves them out;
 *   Better Auth passes its own `crypto.randomUUID()` (core/auth/better-auth.ts).
 * - Timestamps are `timestamptz` read and written as JS `Date`s (what Better Auth expects too).
 */
import { timestamp, uuid } from 'drizzle-orm/pg-core';

export function idColumn() {
  return uuid('id').primaryKey().defaultRandom();
}

export function timestamptz(name: string) {
  return timestamp(name, { withTimezone: true, mode: 'date' });
}

/** `created_at` and `updated_at`, both set by the database on insert; updates move `updated_at`. */
export function auditTimestamps() {
  return {
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  };
}
