import { Badge } from '@/components/ui/badge';
import type { DocumentStatusKind } from './document-status';

const VARIANTS: Record<DocumentStatusKind, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  draft: 'secondary',
  open: 'default',
  done: 'outline',
  cancelled: 'destructive',
};

/**
 * A document's status for list rows and the View page: the label from the shared constants, the
 * colour from the status kind (`document-status.ts`).
 *
 *   <DocumentStatusBadge status={po.status} labels={PURCHASE_ORDER_STATUSES} kinds={PO_KINDS} />
 */
export function DocumentStatusBadge<S extends string>({
  status,
  labels,
  kinds,
}: {
  status: S;
  labels: Readonly<Record<S, string>>;
  kinds: Readonly<Record<S, DocumentStatusKind>>;
}) {
  return <Badge variant={VARIANTS[kinds[status]]}>{labels[status]}</Badge>;
}
