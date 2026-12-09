import type { CompanyUser } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { MustChangePasswordBadge } from './MustChangePasswordBadge';
import { UserConfirmButton, type UserConfirmTexts } from './UserConfirmButton';
import { UserResetPasswordDialog } from './UserResetPasswordDialog';
import { userPaths, usersApi } from './users.api';

function logOutTexts(user: CompanyUser): UserConfirmTexts {
  return {
    action: 'Log out everywhere',
    pending: 'Logging out…',
    title: `Log ${user.name} out everywhere?`,
    description: 'Every session of this user ends on every device. They can log in again.',
  };
}

function activeTexts(user: CompanyUser): UserConfirmTexts {
  return user.isActive
    ? {
        action: 'Deactivate',
        pending: 'Deactivating…',
        title: `Deactivate ${user.name}?`,
        description:
          'They can no longer log in, and every session of theirs ends. You can activate them again at any time.',
      }
    : {
        action: 'Activate',
        pending: 'Activating…',
        title: `Activate ${user.name}?`,
        description: 'They can log in again with their current password.',
      };
}

/**
 * `/settings/users/:id`: one user, with Edit, Reset password, Log out everywhere and
 * Deactivate / Activate per permission. On your own account only Edit is offered: the API refuses
 * the others for yourself (use Change password / Log out instead).
 */
export function UserViewPage() {
  const id = useRecordId();
  const query = usersApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={userPaths.list}
        backLabel="All users"
      />
    );
  }
  return <UserView user={query.data} />;
}

function UserView({ user }: { user: CompanyUser }) {
  const session = useAuthenticatedSession();
  const isSelf = session.user.id === user.id;
  const logOut = usersApi.useLogOut(user.id);
  const setActive = usersApi.useSetActive(user.id);

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={user.name}
        description={user.email}
        badges={
          <>
            <ActiveBadge isActive={user.isActive} />
            <MustChangePasswordBadge mustChange={user.mustChangePassword} />
          </>
        }
        actions={
          <>
            {!isSelf && (
              <>
                <Can permission="settings.users.deactivate">
                  <UserConfirmButton
                    texts={activeTexts(user)}
                    destructive={user.isActive}
                    onConfirm={() => setActive.mutateAsync(!user.isActive)}
                  />
                </Can>
                <Can permission="settings.users.edit">
                  <UserConfirmButton
                    texts={logOutTexts(user)}
                    onConfirm={() => logOut.mutateAsync()}
                  />
                  <UserResetPasswordDialog user={user} />
                </Can>
              </>
            )}
            <Can permission="settings.users.edit">
              <Button asChild>
                <Link to={userPaths.edit(user.id)}>
                  <Pencil />
                  Edit
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Name">{user.name}</DetailItem>
            <DetailItem label="Email">{user.email}</DetailItem>
            <DetailItem label="Mobile">{user.mobile}</DetailItem>
            <DetailItem label="Role">{user.role.name}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={user.isActive} />
            </DetailItem>
            <DetailItem label="Password">
              {user.mustChangePassword ? 'Temporary: must change at next login' : 'Set by the user'}
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(user.createdAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
