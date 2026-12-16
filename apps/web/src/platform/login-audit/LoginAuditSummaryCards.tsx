import type { LoginAuditCounts, LoginAuditSourceFilter } from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/core/api/api-error';
import { useLoginAuditSummary } from './login-audit.api';

const PERIODS = [
  { key: 'today', title: 'Today' },
  { key: 'last7Days', title: 'Last 7 days' },
  { key: 'last30Days', title: 'Last 30 days' },
] as const;

/**
 * Today / 7 days / 30 days (India days, today included): login attempts, successful, failed and
 * lockouts. Follows the source filter only; the other list filters do not change these numbers.
 */
export function LoginAuditSummaryCards({ source }: { source: LoginAuditSourceFilter }) {
  const summary = useLoginAuditSummary(source);

  if (summary.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {isApiError(summary.error) ? summary.error.message : 'Could not load the login totals.'}
      </p>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-3">
      {PERIODS.map((period) => (
        <Card key={period.key}>
          <CardHeader>
            <CardDescription>{period.title}: login attempts</CardDescription>
            <CardTitle className="text-2xl">
              {summary.data === undefined ? (
                <Skeleton className="h-8 w-16" />
              ) : (
                summary.data[period.key].total
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {summary.data === undefined ? (
              <Skeleton className="h-4 w-full" />
            ) : (
              <PeriodCounts counts={summary.data[period.key]} />
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function PeriodCounts({ counts }: { counts: LoginAuditCounts }) {
  return (
    <dl className="grid grid-cols-3 gap-2 text-sm">
      <div>
        <dt className="text-muted-foreground">Successful</dt>
        <dd>{counts.success}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Failed</dt>
        <dd>{counts.failed}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Locked</dt>
        <dd>{counts.locked}</dd>
      </div>
    </dl>
  );
}
