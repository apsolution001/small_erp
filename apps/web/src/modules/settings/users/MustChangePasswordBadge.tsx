import { Badge } from '@/components/ui/badge';

/** Shown while the user still has a temporary password (new user or after a reset). */
export function MustChangePasswordBadge({ mustChange }: { mustChange: boolean }) {
  return mustChange ? <Badge variant="secondary">Must change password</Badge> : null;
}
