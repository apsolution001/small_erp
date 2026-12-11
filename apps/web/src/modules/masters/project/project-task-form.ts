/**
 * Task form values ⇄ the saved task and the request body. Pure, unit-tested. The backend
 * validates; an empty due date travels as `''` and an empty assignee as `null`.
 */
import type { ProjectTask, ProjectTaskInput, ProjectTaskStatus } from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';

export interface ProjectTaskFormValues {
  title: string;
  /** User id; `''` when nobody is assigned (optional). */
  assigneeId: string;
  /** `YYYY-MM-DD`; `''` when none. */
  dueDate: string;
  status: ProjectTaskStatus;
}

export const EMPTY_TASK_VALUES: ProjectTaskFormValues = {
  title: '',
  assigneeId: '',
  dueDate: '',
  status: 'OPEN',
};

export function toTaskFormValues(task: ProjectTask): ProjectTaskFormValues {
  return {
    title: task.title,
    assigneeId: task.assignee?.id ?? '',
    dueDate: task.dueDate ?? '',
    status: task.status,
  };
}

export function toTaskRequest(values: ProjectTaskFormValues): ProjectTaskInput {
  return {
    title: values.title,
    assigneeId: values.assigneeId === '' ? null : values.assigneeId,
    dueDate: values.dueDate,
    status: values.status,
  };
}

/** The full body of a saved task with only its status changed (the Done checkbox). */
export function toggledTaskRequest(task: ProjectTask, done: boolean): ProjectTaskInput {
  return toTaskRequest({ ...toTaskFormValues(task), status: done ? 'DONE' : 'OPEN' });
}

export const TASK_FORM_ERRORS: ServerFormErrorOptions = {
  fields: ['title', 'assigneeId', 'dueDate', 'status'],
};
