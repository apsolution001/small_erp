/**
 * How a project is shown: status labels and badge look, % complete text. Pure, unit-tested.
 * Labels come from the backend's fixed lists in `@erp/shared`.
 */
import { PROJECT_STATUSES, type Project, type ProjectStatus } from '@erp/shared';

export type ProjectBadgeVariant = 'outline' | 'secondary' | 'default' | 'destructive';

/** `ON_HOLD` → "On hold". */
export function projectStatusLabel(status: ProjectStatus): string {
  return PROJECT_STATUSES[status];
}

/** Active work stands out; planned / on hold / completed are quiet; cancelled reads as stopped. */
export function projectStatusVariant(status: ProjectStatus): ProjectBadgeVariant {
  switch (status) {
    case 'PLANNED':
      return 'outline';
    case 'ACTIVE':
      return 'default';
    case 'ON_HOLD':
    case 'COMPLETED':
      return 'secondary';
    case 'CANCELLED':
      return 'destructive';
  }
}

/** `"33% (1 of 3 tasks)"`; `"No tasks"` when the project has none. */
export function progressText(
  project: Pick<Project, 'percentComplete' | 'doneTaskCount' | 'taskCount'>,
): string {
  if (project.taskCount === 0) return 'No tasks';
  const noun = project.taskCount === 1 ? 'task' : 'tasks';
  return `${String(project.percentComplete)}% (${String(project.doneTaskCount)} of ${String(project.taskCount)} ${noun})`;
}
