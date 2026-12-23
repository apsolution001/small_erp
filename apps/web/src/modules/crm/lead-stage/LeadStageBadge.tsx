import type { LeadStageKind, LeadStageRef } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { leadStageBadgeVariant, leadStageKindLabel } from './lead-stage-display';

/** A lead's stage by its company name, coloured by its kind (lists, board, View page). */
export function LeadStageBadge({ stage }: { stage: LeadStageRef }) {
  return <Badge variant={leadStageBadgeVariant(stage.kind)}>{stage.name}</Badge>;
}

/** The fixed kind of a stage ("Open", "Won", "Lost"), in Company settings → CRM. */
export function LeadStageKindBadge({ kind }: { kind: LeadStageKind }) {
  return <Badge variant={leadStageBadgeVariant(kind)}>{leadStageKindLabel(kind)}</Badge>;
}
