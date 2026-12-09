import type { OpportunityStage } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { stageBadgeVariant, stageLabel } from './opportunity-display';

/** The stage of an opportunity, as a badge (lists, cards, View page). */
export function StageBadge({ stage }: { stage: OpportunityStage }) {
  return <Badge variant={stageBadgeVariant(stage)}>{stageLabel(stage)}</Badge>;
}
