/**
 * The audit trail (estate Audit trail rule): every data change, export, denied attempt and auth
 * event writes ONE row, in the same transaction as the change. Write-only and kept forever: a
 * trigger rejects UPDATE, DELETE and TRUNCATE for everyone, and the app role has INSERT + SELECT
 * only (migration 0003).
 *
 * - `company_id` is null only for events without a company (a login attempt for an unknown email).
 * - `user_id` is the actor; null when anonymous (failed login) or the platform owner (CLI reset).
 * - `changes` holds before/after of the changed fields only, never passwords, hashes or tokens
 *   (`core/audit/audit.ts` strips them).
 */
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { idColumn, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { user } from './auth.js';

export const AUDIT_OUTCOMES = ['success', 'denied', 'failed'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const auditLog = pgTable(
  'audit_log',
  {
    id: idColumn(),
    companyId: uuid('company_id').references(() => companies.id),
    userId: uuid('user_id').references(() => user.id),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    changes: jsonb('changes').$type<Record<string, unknown>>(),
    outcome: text('outcome', { enum: AUDIT_OUTCOMES }).notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_company_created_idx').on(t.companyId, t.createdAt.desc()),
    index('audit_log_entity_idx').on(t.entityType, t.entityId),
    index('audit_log_user_idx').on(t.userId),
    check('audit_log_outcome_ck', sql`${t.outcome} in ('success', 'denied', 'failed')`),
  ],
);
