import type { OrganizationUser } from '@erp/shared';
import { UserAccessMenu } from '../../components/UserAccessMenu';
import {
  useOrganizationUserAction,
  useResetOrganizationUserPassword,
} from '../organization-users.api';

/** An active user takes a seat, so these two say what happens to it. */
const DESCRIPTIONS = {
  deactivate:
    'They can no longer log in, and every session of theirs ends. This frees one seat. You can activate them again at any time.',
  activate: 'They can log in again with their current password. This uses one seat.',
};

/** The actions on one user of an organization. */
export function OrganizationUserMenu({
  organizationId,
  user,
}: {
  organizationId: string;
  user: OrganizationUser;
}) {
  const act = useOrganizationUserAction(organizationId, user.id);
  const reset = useResetOrganizationUserPassword(organizationId, user.id);
  return <UserAccessMenu user={user} act={act} reset={reset} descriptions={DESCRIPTIONS} />;
}
