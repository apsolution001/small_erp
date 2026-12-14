/**
 * Projects contracts (README "Projects: basic project tracking"; owner-approved defaults
 * 2026-12-11): a project master and its simple task list. No links to documents, costs,
 * timesheets or attachments (Job Costing is Big ERP).
 *
 * - Code `PRJ-0001` is suggested (`GET /api/projects/next-code`) and editable, unique per company.
 * - The project's lifecycle `status` (PLANNED … CANCELLED) is separate from `isActive`
 *   (inactive = "do not use for new work", like every master). In the list query the generic
 *   `status` stays the Active / Inactive filter; the lifecycle filter is `projectStatus`.
 * - % complete = done tasks / all tasks, rounded down; 0 when the project has no task.
 * - Overdue = a target end date before today while the project is not COMPLETED / CANCELLED.
 */
import { z } from 'zod';
import { optionalDateSchema } from '../core/documents.js';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import {
  masterCodeSchema,
  masterNameSchema,
  moneySchema,
  optionalText,
  recordMetaSchema,
} from './common.js';

const userRefSchema = z.object({ id: z.uuid(), name: z.string() });
const customerRefSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

// ---------- fixed lists (backend-owned; users pick, never add) ----------

export const PROJECT_STATUSES = {
  PLANNED: 'Planned',
  ACTIVE: 'Active',
  ON_HOLD: 'On hold',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
} as const;
export const projectStatusSchema = z.enum(
  ['PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'],
  { error: 'Choose a status.' },
);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

/** Statuses that end a project: such a project is never overdue. */
export const CLOSED_PROJECT_STATUSES: readonly ProjectStatus[] = ['COMPLETED', 'CANCELLED'];

export const PROJECT_TASK_STATUSES = { OPEN: 'Open', DONE: 'Done' } as const;
export const projectTaskStatusSchema = z.enum(['OPEN', 'DONE'], { error: 'Choose a status.' });
export type ProjectTaskStatus = z.infer<typeof projectTaskStatusSchema>;

/** Most tasks one project may hold (same cap as the lines of a document). */
export const MAX_PROJECT_TASKS = 200;

// ---------- project ----------

/** Optional amount: empty → null, else money with up to 2 decimals (never negative). */
const optionalMoneySchema = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(moneySchema.nullable())
  .prefault('');

const TARGET_BEFORE_START = 'Target end date must be on or after the start date.';

export const projectInputSchema = z
  .object({
    code: masterCodeSchema,
    name: masterNameSchema,
    customerId: z.uuid('Choose a customer from the list.').nullable().prefault(null),
    startDate: optionalDateSchema,
    targetEndDate: optionalDateSchema,
    actualEndDate: optionalDateSchema,
    status: projectStatusSchema.prefault('PLANNED'),
    ownerId: z.uuid('Choose the owner.'),
    value: optionalMoneySchema,
    description: optionalText(2000),
  })
  .refine(
    (value) =>
      value.startDate === null ||
      value.targetEndDate === null ||
      value.targetEndDate >= value.startDate,
    { path: ['targetEndDate'], error: TARGET_BEFORE_START },
  );
/** The create / edit body (PATCH sends the full input). */
export type ProjectInput = z.input<typeof projectInputSchema>;

export const projectSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  customer: customerRefSchema.nullable(),
  startDate: z.iso.date().nullable(),
  targetEndDate: z.iso.date().nullable(),
  actualEndDate: z.iso.date().nullable(),
  status: projectStatusSchema,
  owner: userRefSchema,
  /** numeric(15,2) as text (`"150000.00"`), or null when not given. */
  value: z.string().nullable(),
  description: z.string().nullable(),
  taskCount: z.int().nonnegative(),
  doneTaskCount: z.int().nonnegative(),
  /** 0–100, rounded down; 0 when there is no task. */
  percentComplete: z.int().min(0).max(100),
  /** Target end date before today (India time) and not Completed / Cancelled. */
  isOverdue: z.boolean(),
  ...recordMetaSchema.shape,
});
export type Project = z.infer<typeof projectSchema>;

export const projectListQuerySchema = listQuerySchema([
  'code',
  'name',
  'status',
  'targetEndDate',
]).extend({
  projectStatus: projectStatusSchema.optional(),
  customerId: z.uuid().optional(),
  ownerId: z.uuid().optional(),
  /** `overdue=true` keeps overdue projects only; absent = no overdue filter. */
  overdue: z.literal('true').optional(),
});
export const projectListResponseSchema = listResponseSchema(projectSchema);

// ---------- tasks ----------

export const projectTaskInputSchema = z.object({
  title: z.string().trim().min(1, 'Enter the task.').max(200, 'Use at most 200 characters.'),
  assigneeId: z.uuid('Choose someone from the list.').nullable().prefault(null),
  dueDate: optionalDateSchema,
  status: projectTaskStatusSchema.prefault('OPEN'),
});
/** The create / edit body of a task (PATCH sends the full input). */
export type ProjectTaskInput = z.input<typeof projectTaskInputSchema>;

export const projectTaskSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  title: z.string(),
  assignee: userRefSchema.nullable(),
  dueDate: z.iso.date().nullable(),
  status: projectTaskStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type ProjectTask = z.infer<typeof projectTaskSchema>;

/** `GET /api/projects/:id/tasks`: every task of the project (at most `MAX_PROJECT_TASKS`). */
export const projectTaskListResponseSchema = z.object({ items: z.array(projectTaskSchema) });
export type ProjectTaskList = z.infer<typeof projectTaskListResponseSchema>;

/** `/api/projects/:id/tasks/:taskId`. */
export const projectTaskParamsSchema = z.object({ id: z.uuid(), taskId: z.uuid() });
