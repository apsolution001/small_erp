import { Badge } from '@/components/ui/badge';

/** "Active" / "Inactive" badge for list rows, view pages and dropdown options. */
export function ActiveBadge({ isActive }: { isActive: boolean }) {
  return isActive ? (
    <Badge variant="outline">Active</Badge>
  ) : (
    <Badge variant="secondary">Inactive</Badge>
  );
}
