/**
 * Projects: basic project tracking with optional customer reference, dates, status and owner.
 * Tasks within a project track completion (% done = done/total).
 */
import { z } from 'zod';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import {
  masterCodeSchema,
  masterNameSchema,
  moneySchema,
  optionalText,
  recordMetaSchema,
} from './common.js';

/** Project status: fixed backend list. */
export const PROJECT_STATUSES = {
  PLANNED: 'Planned',
  ACTIVE: 'Active',
  ON_HOLD: 'On hold',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
} as const;
export type ProjectStatus = keyof typeof PROJECT_STATUSES;
export const projectStatusSchema = z.enum(['PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']);

/** Task status within a project. */
export const TASK_STATUSES = {
  OPEN: 'Open',
  DONE: 'Done',
} as const;
export type TaskStatus = keyof typeof TASK_STATUSES;
export const taskStatusSchema = z.enum(['OPEN', 'DONE']);

/** Date string ISO format YYYY-MM-DD. */
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date in YYYY-MM-DD format.');

const refSchema = z.object({ id: z.uuid(), name: z.string() });

export const projectTaskInputSchema = z.object({
  title: z.string().trim().min(1, 'Enter a task title.').max(200),
  assigneeUserId: z.uuid().nullable().prefault(null),
  dueDate: dateSchema.nullable().prefault(null),
  status: taskStatusSchema.prefault('OPEN'),
});
export type ProjectTaskInput = z.input<typeof projectTaskInputSchema>;

export const projectTaskSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  assigneeUserId: z.uuid().nullable(),
  dueDate: z.string().nullable(),
  status: taskStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type ProjectTask = z.infer<typeof projectTaskSchema>;

export const projectInputSchema = z.object({
  code: masterCodeSchema,
  name: masterNameSchema,
  customerId: z.uuid().nullable().prefault(null),
  startDate: dateSchema.nullable().prefault(null),
  targetEndDate: dateSchema.nullable().prefault(null),
  actualEndDate: dateSchema.nullable().prefault(null),
  status: projectStatusSchema.prefault('PLANNED'),
  ownerUserId: z.uuid().nullable().prefault(null),
  value: moneySchema.nullable().prefault(null),
  description: optionalText(500),
});
export type ProjectInput = z.input<typeof projectInputSchema>;

export const projectSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  customer: refSchema.nullable(),
  startDate: z.string().nullable(),
  targetEndDate: z.string().nullable(),
  actualEndDate: z.string().nullable(),
  status: projectStatusSchema,
  owner: refSchema.nullable(),
  value: z.string().nullable(),
  description: z.string().nullable(),
  tasks: z.array(projectTaskSchema).optional(),
  ...recordMetaSchema.shape,
});
export type Project = z.infer<typeof projectSchema>;

export const projectListQuerySchema = listQuerySchema(['code', 'name']).extend({
  status: projectStatusSchema.optional(),
});
export const projectListResponseSchema = listResponseSchema(projectSchema);
