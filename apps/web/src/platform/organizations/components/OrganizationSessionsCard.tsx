import { ONLINE_WINDOW_MINUTES, type OrganizationSession } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { formatDateTime } from '@/core/page/format';
import { UserConfirmButton } from '@/modules/settings/users/UserConfirmButton';
import { useOrganizationUserAction } from '../organization-users.api';
import { useOrganizationSessions } from '../organizations.api';

/** Who is logged in to the organization now, on which device; refreshed every minute. */
export function OrganizationSessionsCard({ organizationId }: { organizationId: string }) {
  const sessions = useOrganizationSessions(organizationId);
  const rows = sessions.data?.items ?? [];
  const online = rows.filter((row) => row.online).length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Logged in now</CardTitle>
        <CardDescription>
          {sessions.data === undefined
            ? 'Users with an open login.'
            : `${String(online)} online of ${String(rows.length)} logged in. Online means active in the last ${String(ONLINE_WINDOW_MINUTES)} minutes.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {sessions.isError && (
          <FormAlert message={serverFormErrors(sessions.error, { fields: [] }).form} />
        )}
        {sessions.isPending && <Skeleton className="h-24 w-full" />}
        {sessions.data !== undefined && (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Device</TableHead>
                  <TableHead>IP address</TableHead>
                  <TableHead>Logged in</TableHead>
                  <TableHead>Last active</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-muted-foreground">
                      Nobody is logged in.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <SessionRow key={row.id} organizationId={organizationId} session={row} />
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SessionRow({
  organizationId,
  session,
}: {
  organizationId: string;
  session: OrganizationSession;
}) {
  const act = useOrganizationUserAction(organizationId, session.userId);
  return (
    <TableRow>
      <TableCell>
        {session.name}
        <div className="text-muted-foreground">{session.email}</div>
      </TableCell>
      <TableCell>{session.device ?? 'Unknown'}</TableCell>
      <TableCell>{session.ip}</TableCell>
      <TableCell>{formatDateTime(session.loggedInAt)}</TableCell>
      <TableCell>
        {session.online ? <Badge>Online</Badge> : formatDateTime(session.lastSeenAt)}
      </TableCell>
      <TableCell className="text-right">
        <UserConfirmButton
          texts={{
            action: 'Log out',
            pending: 'Logging out…',
            title: `Log ${session.name} out?`,
            description: 'Their login ends at once. They can log in again.',
          }}
          onConfirm={() => act.mutateAsync('logout')}
        />
      </TableCell>
    </TableRow>
  );
}
