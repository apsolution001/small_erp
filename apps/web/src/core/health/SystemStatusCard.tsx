import type { DependencyStatus } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useHealth } from './health.api';

const STATUS_LABEL: Record<DependencyStatus, string> = {
  up: 'Running',
  down: 'Down',
  not_configured: 'Not configured',
};

function StatusRow({ name, status }: { name: string; status: DependencyStatus }) {
  return (
    <div className="flex items-center justify-between">
      <span>{name}</span>
      <Badge
        variant={status === 'down' ? 'destructive' : status === 'up' ? 'default' : 'secondary'}
      >
        {STATUS_LABEL[status]}
      </Badge>
    </div>
  );
}

/** Shows whether the API, database and Redis are reachable. */
export function SystemStatusCard() {
  const health = useHealth();

  return (
    <Card>
      <CardHeader>
        <CardTitle>System status</CardTitle>
        <CardDescription>API, database and Redis. Refreshes every 30 seconds.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {health.isPending ? (
          <Skeleton className="h-20" />
        ) : health.isError ? (
          <StatusRow name="API" status="down" />
        ) : (
          <>
            <StatusRow name="API" status="up" />
            {/* Sent to signed-in users only; missing if the session ended meanwhile. */}
            {health.data.database !== undefined && (
              <StatusRow name="Database" status={health.data.database} />
            )}
            {health.data.redis !== undefined && (
              <StatusRow name="Redis" status={health.data.redis} />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
