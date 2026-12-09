import { ALL_PERMISSIONS, type Role } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { AdminRoleNote } from './AdminRoleNote';
import { PermissionGrid } from './PermissionGrid';
import { roleApi, rolePaths } from './roles.api';

function userCountText(count: number): string {
  return count === 1 ? '1 user' : `${String(count)} users`;
}

/**
 * `/settings/roles/:id`: one role with its permission grid (read-only). Edit and Deactivate /
 * Activate per permission; the Admin role offers neither (the API refuses both).
 */
export function RoleViewPage() {
  const id = useRecordId();
  const query = roleApi.useRecord(id);
  const setActive = roleApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={rolePaths.list}
        backLabel="All roles"
      />
    );
  }
  const role: Role = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={role.name}
        description={userCountText(role.userCount)}
        badges={
          <>
            {role.isDefault && <Badge variant="secondary">Default</Badge>}
            <ActiveBadge isActive={role.isActive} />
          </>
        }
        actions={
          role.isAdmin ? undefined : (
            <>
              <Can permission="settings.roles.deactivate">
                <ActiveToggleButton
                  entity="role"
                  recordName={role.name}
                  isActive={role.isActive}
                  onConfirm={(active) => setActive.mutateAsync(active)}
                />
              </Can>
              <Can permission="settings.roles.edit">
                <Button asChild>
                  <Link to={rolePaths.edit(role.id)}>
                    <Pencil />
                    Edit
                  </Link>
                </Button>
              </Can>
            </>
          )
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Name">{role.name}</DetailItem>
            <DetailItem label="Users">{role.userCount}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={role.isActive} />
            </DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Permissions</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {role.isAdmin && <AdminRoleNote />}
          <PermissionGrid value={role.isAdmin ? ALL_PERMISSIONS : role.permissions} />
        </CardContent>
      </Card>
    </div>
  );
}
