/**
 * Project form helpers: conversion between user input and API requests.
 */
import { PROJECT_STATUSES, type Project, type ProjectInput } from '@erp/shared';

export interface ProjectFormValues {
  code: string;
  name: string;
  customerId: string | null;
  startDate: string;
  targetEndDate: string;
  actualEndDate: string;
  status: string;
  ownerUserId: string | null;
  value: string;
  description: string;
}

export const FORM_ERROR_MAP = {
  default: 'An error occurred while saving the project.',
};

export function emptyProjectValues(suggestedCode: string = ''): ProjectFormValues {
  return {
    code: suggestedCode,
    name: '',
    customerId: null,
    startDate: '',
    targetEndDate: '',
    actualEndDate: '',
    status: 'PLANNED',
    ownerUserId: null,
    value: '',
    description: '',
  };
}

export function toProjectFormValues(project: Project): ProjectFormValues {
  return {
    code: project.code,
    name: project.name,
    customerId: project.customer?.id ?? null,
    startDate: project.startDate ?? '',
    targetEndDate: project.targetEndDate ?? '',
    actualEndDate: project.actualEndDate ?? '',
    status: project.status,
    ownerUserId: project.owner?.id ?? null,
    value: project.value ?? '',
    description: project.description ?? '',
  };
}

export function toProjectRequest(values: ProjectFormValues): ProjectInput {
  return {
    code: values.code,
    name: values.name,
    customerId: values.customerId,
    startDate: values.startDate || null,
    targetEndDate: values.targetEndDate || null,
    actualEndDate: values.actualEndDate || null,
    status: values.status as any,
    ownerUserId: values.ownerUserId,
    value: values.value || null,
    description: values.description || null,
  };
}
