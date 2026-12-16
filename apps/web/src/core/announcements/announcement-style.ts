/**
 * How each announcement type looks in a banner: the shadcn Alert variant and its icon. Info and
 * Update are calm (default); Warning and Maintenance need attention (destructive).
 */
import { Info, Sparkles, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react';
import type { AnnouncementType } from '@erp/shared';

export interface AnnouncementStyle {
  readonly variant: 'default' | 'destructive';
  readonly icon: LucideIcon;
}

export const ANNOUNCEMENT_STYLES: Readonly<Record<AnnouncementType, AnnouncementStyle>> = {
  INFO: { variant: 'default', icon: Info },
  UPDATE: { variant: 'default', icon: Sparkles },
  WARNING: { variant: 'destructive', icon: TriangleAlert },
  MAINTENANCE: { variant: 'destructive', icon: Wrench },
};
