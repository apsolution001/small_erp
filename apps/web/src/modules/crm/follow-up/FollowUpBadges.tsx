import type { FollowUp } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { followUpStatusLabel } from './follow-up.api';
import { formatIndiaDateTime, isOverdue } from './follow-up-time';

const VARIANTS: Record<FollowUp['status'], 'default' | 'secondary' | 'outline'> = {
  PLANNED: 'default',
  DONE: 'secondary',
  CANCELLED: 'outline',
};

/** A follow-up's status (Planned, Done, Cancelled). */
export function FollowUpStatusBadge({ status }: { status: FollowUp['status'] }) {
  return <Badge variant={VARIANTS[status]}>{followUpStatusLabel(status)}</Badge>;
}

/** The due date and time (India time), marked "Overdue" when it is planned and the time passed. */
export function FollowUpDue({ followUp }: { followUp: Pick<FollowUp, 'status' | 'dueAt'> }) {
  return (
    <span className="inline-flex items-center gap-2">
      {formatIndiaDateTime(followUp.dueAt)}
      {isOverdue(followUp) && <Badge variant="destructive">Overdue</Badge>}
    </span>
  );
}
