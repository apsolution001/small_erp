import { ORGANIZATION_HEALTH, type OrganizationHealth } from '@erp/shared';
import { Badge } from '@/components/ui/badge';

export function OrganizationHealthBadge({ health }: { health: OrganizationHealth }) {
  return (
    <Badge variant={health === 'at_risk' ? 'destructive' : 'secondary'}>
      {ORGANIZATION_HEALTH[health]}
    </Badge>
  );
}
