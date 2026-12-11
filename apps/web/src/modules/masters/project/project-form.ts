/**
 * Project form values ⇄ the saved record and the request body. Pure, unit-tested. The values are
 * what the user typed; the backend validates (no client validation). Empty optional fields travel
 * as `''` (dates, value, description) or `null` (customer), exactly what the shared schema turns
 * into `null`.
 */
import type { Project, ProjectInput, ProjectStatus } from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';

export interface ProjectFormValues {
  code: string;
  name: string;
  /** Customer id; `''` when none (optional). */
  customerId: string;
  /** `YYYY-MM-DD` from the date inputs; `''` when none. */
  startDate: string;
  targetEndDate: string;
  actualEndDate: string;
  status: ProjectStatus;
  /** User id; `''` until one is chosen. */
  ownerId: string;
  /** Amount as typed (`"150000.50"`); `''` when none. */
  value: string;
  description: string;
}

/** A new project: the suggested code, status Planned, owned by the logged-in user. */
export function emptyProjectValues(code: string, currentUserId: string): ProjectFormValues {
  return {
    code,
    name: '',
    customerId: '',
    startDate: '',
    targetEndDate: '',
    actualEndDate: '',
    status: 'PLANNED',
    ownerId: currentUserId,
    value: '',
    description: '',
  };
}

export function toProjectFormValues(project: Project): ProjectFormValues {
  return {
    code: project.code,
    name: project.name,
    customerId: project.customer?.id ?? '',
    startDate: project.startDate ?? '',
    targetEndDate: project.targetEndDate ?? '',
    actualEndDate: project.actualEndDate ?? '',
    status: project.status,
    ownerId: project.owner.id,
    value: project.value ?? '',
    description: project.description ?? '',
  };
}

/** The create / edit body (PATCH sends the full input). */
export function toProjectRequest(values: ProjectFormValues): ProjectInput {
  return {
    code: values.code,
    name: values.name,
    customerId: values.customerId === '' ? null : values.customerId,
    startDate: values.startDate,
    targetEndDate: values.targetEndDate,
    actualEndDate: values.actualEndDate,
    status: values.status,
    ownerId: values.ownerId,
    value: values.value,
    description: values.description,
  };
}

export const PROJECT_FORM_ERRORS: ServerFormErrorOptions = {
  fields: [
    'code',
    'name',
    'customerId',
    'startDate',
    'targetEndDate',
    'actualEndDate',
    'status',
    'ownerId',
    'value',
    'description',
  ],
};
