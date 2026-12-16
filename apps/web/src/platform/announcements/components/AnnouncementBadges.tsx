import { Badge } from '@/components/ui/badge';
import {
  ANNOUNCEMENT_STATUSES,
  ANNOUNCEMENT_TYPES,
  type AnnouncementStatus,
  type AnnouncementType,
} from '@erp/shared';

type BadgeVariant = 'default' | 'secondary' | 'outline' | 'destructive';

/** Showing now = filled; not yet = soft; over = outlined. */
const STATUS_VARIANTS: Readonly<Record<AnnouncementStatus, BadgeVariant>> = {
  ACTIVE: 'default',
  SCHEDULED: 'secondary',
  ENDED: 'outline',
};

/** Warning and maintenance stand out; info and update are plain. */
const TYPE_VARIANTS: Readonly<Record<AnnouncementType, BadgeVariant>> = {
  INFO: 'secondary',
  UPDATE: 'secondary',
  WARNING: 'destructive',
  MAINTENANCE: 'destructive',
};

export function AnnouncementStatusBadge({ status }: { status: AnnouncementStatus }) {
  return <Badge variant={STATUS_VARIANTS[status]}>{ANNOUNCEMENT_STATUSES[status]}</Badge>;
}

export function AnnouncementTypeBadge({ type }: { type: AnnouncementType }) {
  return <Badge variant={TYPE_VARIANTS[type]}>{ANNOUNCEMENT_TYPES[type]}</Badge>;
}
