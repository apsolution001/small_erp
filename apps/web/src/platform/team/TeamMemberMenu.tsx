import type { TeamMember } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { usePlatformUser } from '../auth/platform-session-context';
import { UserAccessMenu } from '../components/UserAccessMenu';
import { useResetTeamMemberPassword, useTeamMemberAction } from './team.api';

/**
 * The actions on one team member. On your own row there are none (the API refuses them too): your
 * user menu has Change password and Log out.
 */
export function TeamMemberMenu({ member }: { member: TeamMember }) {
  const me = usePlatformUser();
  const act = useTeamMemberAction(member.id);
  const reset = useResetTeamMemberPassword(member.id);
  if (member.id === me.id) return <Badge variant="secondary">You</Badge>;
  return <UserAccessMenu user={member} act={act} reset={reset} />;
}
