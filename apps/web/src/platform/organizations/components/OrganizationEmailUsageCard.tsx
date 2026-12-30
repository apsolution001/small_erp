import {
  ORGANIZATION_EMAIL_KINDS,
  organizationEmailKindSchema,
  type EmailUsage,
  type EmailUsageUser,
} from '@erp/shared';
import { useState } from 'react';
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
import { SearchableSelect } from '@/core/options/SearchableSelect';
import { useOrganizationEmailUsage } from '../organizations.api';

const KINDS = organizationEmailKindSchema.options;
const MONTH_NAME = new Intl.DateTimeFormat('en-IN', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-12` → `December 2026`. */
function monthLabel(month: string): string {
  return MONTH_NAME.format(new Date(`${month}-01T00:00:00Z`));
}

/**
 * How many emails were sent for the organization: per user for one month, and per month for the last
 * year. Counts only, never who they were sent to. The organization's own emails (which may be
 * charged later) are kept apart from Cipherverse's own.
 */
export function OrganizationEmailUsageCard({ organizationId }: { organizationId: string }) {
  const [month, setMonth] = useState<string | null>(null);
  const usage = useOrganizationEmailUsage(organizationId, month);

  return (
    <Card aria-busy={usage.isFetching}>
      <CardHeader>
        <CardTitle>Emails sent</CardTitle>
        <CardDescription>
          Emails that left Small ERP for this organization. Failed emails are not counted.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {usage.isError && (
          <FormAlert message={serverFormErrors(usage.error, { fields: [] }).form} />
        )}
        {usage.isPending && <Skeleton className="h-24 w-full" />}
        {usage.data !== undefined && (
          <>
            <SearchableSelect
              aria-label="Month"
              width="fit"
              options={usage.data.months.map((row) => ({
                value: row.month,
                label: monthLabel(row.month),
              }))}
              value={month ?? usage.data.month}
              onChange={setMonth}
            />
            <UserTable users={usage.data.users} />
            <MonthTable months={usage.data.months} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function UserTable({ users }: { users: readonly EmailUsageUser[] }) {
  const sum = (count: (user: EmailUsageUser) => number) =>
    users.reduce((total, user) => total + count(user), 0);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Sent by</TableHead>
            {KINDS.map((kind) => (
              <TableHead key={kind} className="text-right">
                {ORGANIZATION_EMAIL_KINDS[kind]}
              </TableHead>
            ))}
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.length === 0 ? (
            <TableRow>
              <TableCell colSpan={KINDS.length + 2} className="text-muted-foreground">
                No emails in this month.
              </TableCell>
            </TableRow>
          ) : (
            <>
              {users.map((user) => (
                <TableRow key={user.userId ?? 'automatic'}>
                  <TableCell>{user.userId === null ? 'Automatic' : user.name}</TableCell>
                  {KINDS.map((kind) => (
                    <TableCell key={kind} className="text-right">
                      {user.counts[kind]}
                    </TableCell>
                  ))}
                  <TableCell className="text-right">{user.total}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell>All</TableCell>
                {KINDS.map((kind) => (
                  <TableCell key={kind} className="text-right">
                    {sum((user) => user.counts[kind])}
                  </TableCell>
                ))}
                <TableCell className="text-right">{sum((user) => user.total)}</TableCell>
              </TableRow>
            </>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function MonthTable({ months }: { months: EmailUsage['months'] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead className="text-right">Organization's emails</TableHead>
            <TableHead className="text-right">From Cipherverse (password codes, billing)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {months.map((row) => (
            <TableRow key={row.month}>
              <TableCell>{monthLabel(row.month)}</TableCell>
              <TableCell className="text-right">{row.organization}</TableCell>
              <TableCell className="text-right">{row.cipherverse}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
