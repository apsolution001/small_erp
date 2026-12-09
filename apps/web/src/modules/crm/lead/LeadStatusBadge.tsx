import type { LeadStatus } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { leadStatusLabel } from './lead.api';

const VARIANTS: Record<LeadStatus, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  NEW: 'default',
  CONTACTED: 'secondary',
  QUALIFIED: 'outline',
  LOST: 'destructive',
  CONVERTED: 'outline',
};

/** A lead's status (New, Contacted, Qualified, Lost, Converted) for list rows and the View page. */
export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  return <Badge variant={VARIANTS[status]}>{leadStatusLabel(status)}</Badge>;
}
