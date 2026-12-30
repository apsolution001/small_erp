import type { OrganizationUser } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDateTime } from '@/core/page/format';
import { MustChangePasswordBadge } from '@/modules/settings/users/MustChangePasswordBadge';
import { OrganizationUserMenu } from './OrganizationUserMenu';

/**
 * The organization's users as the platform sees them: who they are, their role and last login,
 * with the actions on each one. No permissions and no activity. All users fit on screen (the count is bounded by seats plus
 * inactive users), so this is a plain table inside the detail page, like a document's lines.
 */
export function OrganizationUsersCard({
  organizationId,
  users,
}: {
  organizationId: string;
  users: readonly OrganizationUser[];
}) {
  const active = users.filter((user) => user.isActive).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Users</CardTitle>
        <CardDescription>
          {active} active of {users.length}. Inactive users do not use a seat.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Mobile</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last login</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-muted-foreground">
                    No users.
                  </TableCell>
                </TableRow>
              ) : (
                users.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell>{user.name}</TableCell>
                    <TableCell>{user.email}</TableCell>
                    <TableCell>{user.mobile}</TableCell>
                    <TableCell>{user.roleName}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={user.isActive ? 'outline' : 'secondary'}>
                          {user.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                        <MustChangePasswordBadge mustChange={user.mustChangePassword} />
                      </div>
                    </TableCell>
                    <TableCell>
                      {user.lastLoginAt === null ? 'Never' : formatDateTime(user.lastLoginAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <OrganizationUserMenu organizationId={organizationId} user={user} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
