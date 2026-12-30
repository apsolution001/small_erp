import {
  SECURITY_ALERT_IP_FAILURES,
  type PlatformLoginAuditRow,
  type SecurityAlerts,
} from '@erp/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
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
import { loginAuditOn, useSecurityAlerts } from './security-alerts.api';

/** Today's IP addresses with many failed logins, and today's lockouts; refreshed every minute. */
export function SecurityAlertsCard() {
  const { data, isPending, isError, error } = useSecurityAlerts();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Security alerts today</CardTitle>
        <CardDescription>
          IP addresses with {SECURITY_ALERT_IP_FAILURES} or more failed logins, and logins locked
          for 15 minutes after too many wrong passwords.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isError && <FormAlert message={serverFormErrors(error, { fields: [] }).form} />}
        {isPending && <Skeleton className="h-24 w-full" />}
        {data !== undefined && <Alerts alerts={data} />}
      </CardContent>
    </Card>
  );
}

function Alerts({ alerts }: { alerts: SecurityAlerts }) {
  const { today, ips, lockouts } = alerts;
  if (ips.total === 0 && lockouts.total === 0) {
    return <p className="text-sm text-muted-foreground">No security alerts today.</p>;
  }
  return (
    <>
      {ips.total > 0 && (
        <AlertTable
          heads={['IP address', 'Failed logins', 'Emails tried', 'Last try']}
          shown={ips.items.length}
          total={ips.total}
        >
          {ips.items.map((row) => (
            <TableRow key={row.ip}>
              <TableCell>
                <Button variant="link" asChild>
                  <Link to={loginAuditOn(today, { ip: row.ip, result: 'failed' })}>{row.ip}</Link>
                </Button>
              </TableCell>
              <TableCell>{row.failed}</TableCell>
              <TableCell>{row.emails}</TableCell>
              <TableCell>{formatDateTime(row.lastAt)}</TableCell>
            </TableRow>
          ))}
        </AlertTable>
      )}
      {lockouts.total > 0 && (
        <AlertTable
          heads={['Locked login', 'Organization', 'IP address', 'Locked at']}
          shown={lockouts.items.length}
          total={lockouts.total}
        >
          {lockouts.items.map((row) => (
            <TableRow key={row.id}>
              <TableCell>
                <LockedLogin row={row} today={today} />
              </TableCell>
              <TableCell>{organizationOf(row)}</TableCell>
              <TableCell>{row.ip ?? '—'}</TableCell>
              <TableCell>{formatDateTime(row.createdAt)}</TableCell>
            </TableRow>
          ))}
        </AlertTable>
      )}
    </>
  );
}

function AlertTable({
  heads,
  shown,
  total,
  children,
}: {
  heads: readonly string[];
  shown: number;
  total: number;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              {heads.map((head) => (
                <TableHead key={head}>{head}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>{children}</TableBody>
        </Table>
      </div>
      {total > shown && (
        <p className="text-sm text-muted-foreground">
          Showing {shown} of {total}.
        </p>
      )}
    </div>
  );
}

function LockedLogin({ row, today }: { row: PlatformLoginAuditRow; today: string }) {
  const email = row.user?.email ?? row.typedEmail;
  if (email === null) return 'Unknown email';
  return (
    <Button variant="link" asChild>
      <Link to={loginAuditOn(today, { search: email })}>{email}</Link>
    </Button>
  );
}

function organizationOf(row: PlatformLoginAuditRow): string {
  if (row.source === 'team') return 'Cipherverse team';
  return row.organization?.name ?? 'No such user';
}
