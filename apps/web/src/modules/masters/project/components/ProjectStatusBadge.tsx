import type { ProjectStatus } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { projectStatusLabel, projectStatusVariant } from '../project-display';

/** The project's lifecycle status, plus "Overdue" when it is (lists and the View page). */
export function ProjectStatusBadge({
  status,
  isOverdue,
}: {
  status: ProjectStatus;
  isOverdue: boolean;
}) {
  return (
    <>
      <Badge variant={projectStatusVariant(status)}>{projectStatusLabel(status)}</Badge>
      {isOverdue ? <Badge variant="destructive">Overdue</Badge> : null}
    </>
  );
}
