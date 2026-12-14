import {
  projectInputSchema,
  projectTaskInputSchema,
  type Project,
  type ProjectTask,
} from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { progressText, projectStatusVariant } from './project-display';
import { emptyProjectValues, toProjectFormValues, toProjectRequest } from './project-form';
import {
  EMPTY_TASK_VALUES,
  toggledTaskRequest,
  toTaskFormValues,
  toTaskRequest,
} from './project-task-form';

const ME = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const CUSTOMER = '4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d';

const PROJECT: Project = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'PRJ-0001',
  name: 'Fit-out',
  customer: { id: CUSTOMER, code: 'CUS-0001', name: 'Acme' },
  startDate: '2026-11-01',
  targetEndDate: null,
  actualEndDate: null,
  status: 'ON_HOLD',
  owner: { id: ME, name: 'Ravi' },
  value: null,
  description: null,
  taskCount: 0,
  doneTaskCount: 0,
  percentComplete: 0,
  isOverdue: false,
  isActive: true,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
};

describe('project form values', () => {
  it('a new project: suggested code, Planned, owned by me, empty optional fields', () => {
    const values = emptyProjectValues('PRJ-0007', ME);
    expect(values).toMatchObject({ code: 'PRJ-0007', status: 'PLANNED', ownerId: ME });
    // Empty optional fields become null in the shared schema.
    const parsed = projectInputSchema.parse({ ...toProjectRequest(values), name: 'X' });
    expect(parsed).toMatchObject({
      customerId: null,
      startDate: null,
      targetEndDate: null,
      actualEndDate: null,
      value: null,
      description: null,
    });
  });

  it('round-trips a saved project; null fields become empty text', () => {
    const values = toProjectFormValues(PROJECT);
    expect(values).toMatchObject({
      customerId: CUSTOMER,
      startDate: '2026-11-01',
      targetEndDate: '',
      value: '',
      description: '',
      status: 'ON_HOLD',
    });
    expect(toProjectRequest(values)).toMatchObject({ customerId: CUSTOMER, ownerId: ME });
    expect(toProjectRequest({ ...values, customerId: '' }).customerId).toBeNull();
  });
});

describe('task form values', () => {
  const task: ProjectTask = {
    id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
    projectId: PROJECT.id,
    title: 'Order racks',
    assignee: { id: ME, name: 'Ravi' },
    dueDate: '2026-11-20',
    status: 'OPEN',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
  };

  it('an empty task is Open with nobody assigned and no due date', () => {
    expect(
      projectTaskInputSchema.parse({ ...toTaskRequest(EMPTY_TASK_VALUES), title: 'A' }),
    ).toEqual({
      title: 'A',
      assigneeId: null,
      dueDate: null,
      status: 'OPEN',
    });
  });

  it('round-trips a saved task and toggles only the status', () => {
    expect(toTaskRequest(toTaskFormValues(task))).toEqual({
      title: 'Order racks',
      assigneeId: ME,
      dueDate: '2026-11-20',
      status: 'OPEN',
    });
    expect(toggledTaskRequest(task, true)).toEqual({
      title: 'Order racks',
      assigneeId: ME,
      dueDate: '2026-11-20',
      status: 'DONE',
    });
    expect(toggledTaskRequest({ ...task, status: 'DONE', assignee: null }, false)).toMatchObject({
      assigneeId: null,
      status: 'OPEN',
    });
  });
});

describe('project display', () => {
  it('progress text', () => {
    expect(progressText({ taskCount: 0, doneTaskCount: 0, percentComplete: 0 })).toBe('No tasks');
    expect(progressText({ taskCount: 1, doneTaskCount: 1, percentComplete: 100 })).toBe(
      '100% (1 of 1 task)',
    );
    expect(progressText({ taskCount: 3, doneTaskCount: 2, percentComplete: 66 })).toBe(
      '66% (2 of 3 tasks)',
    );
  });

  it('status badge variants', () => {
    expect(projectStatusVariant('ACTIVE')).toBe('default');
    expect(projectStatusVariant('PLANNED')).toBe('outline');
    expect(projectStatusVariant('CANCELLED')).toBe('destructive');
  });
});
