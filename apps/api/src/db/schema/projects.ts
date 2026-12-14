/**
 * Projects (README: basic project tracking; owner-approved fields 2026-12-11): a project master
 * with a simple task list. No links to documents, costs, timesheets or attachments (Job Costing is
 * Big ERP).
 *
 * Both tables are company tables: `company_id` + index + RLS (migration 0017). The fixed lists
 * (project status, task status) live in the shared contract `packages/shared/src/masters/projects.ts`
 * and are mirrored by CHECK constraints here.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  numeric,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';
import { customers } from './masters.js';

function companyColumns() {
  return {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  };
}

/** A project. Code `PRJ-0001` is suggested and editable, unique per company (any case). */
export const projects = pgTable(
  'projects',
  {
    ...companyColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    customerId: uuid('customer_id').references(() => customers.id),
    startDate: date('start_date'),
    targetEndDate: date('target_end_date'),
    actualEndDate: date('actual_end_date'),
    status: text('status').notNull().default('PLANNED'),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => user.id),
    /** Information only: never posted anywhere. */
    value: numeric('value', { precision: 15, scale: 2 }),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    index('projects_company_status_idx').on(t.companyId, t.status),
    uniqueIndex('projects_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('projects_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('projects_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('projects_customer_idx').on(t.customerId),
    index('projects_owner_idx').on(t.ownerId),
    check(
      'projects_status_ck',
      sql`${t.status} in ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED')`,
    ),
    check(
      'projects_target_after_start_ck',
      sql`${t.startDate} is null or ${t.targetEndDate} is null or ${t.targetEndDate} >= ${t.startDate}`,
    ),
    check('projects_value_ck', sql`${t.value} is null or ${t.value} >= 0`),
  ],
);

/** A task of a project: title, optional assignee and due date, Open / Done. */
export const projectTasks = pgTable(
  'project_tasks',
  {
    ...companyColumns(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    assigneeId: uuid('assignee_id').references(() => user.id),
    dueDate: date('due_date'),
    status: text('status').notNull().default('OPEN'),
  },
  (t) => [
    index('project_tasks_company_project_idx').on(t.companyId, t.projectId),
    index('project_tasks_assignee_idx').on(t.assigneeId),
    check('project_tasks_status_ck', sql`${t.status} in ('OPEN', 'DONE')`),
  ],
);
