import { AT_RISK_DAYS, USAGE_DAYS, type OrganizationDetail } from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { OrganizationHealthBadge } from './OrganizationHealthBadge';

/** Whether the organization really uses the app: last use, active users and new records. */
export function OrganizationUsageCard({ detail }: { detail: OrganizationDetail }) {
  const { usage, users, recordCounts } = detail;
  const added = recordCounts.reduce((sum, entry) => sum + entry.recent, 0);
  const period = `last ${String(USAGE_DAYS)} days`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Usage and health</CardTitle>
        <CardDescription>
          At risk means nobody used SAKH for {AT_RISK_DAYS} days or more.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailItem label="Health">
            {usage.health !== null && <OrganizationHealthBadge health={usage.health} />}
            {usage.health === null && 'Not checked: suspended or expired'}
          </DetailItem>
          <DetailItem label="Last used">
            {usage.lastUsedAt === null ? 'Never' : formatDateTime(usage.lastUsedAt)}
          </DetailItem>
          <DetailItem label={`Users active in the ${period}`}>
            {`${String(usage.activeUsers)} of ${String(users.length)}`}
          </DetailItem>
          <DetailItem label={`Records added in the ${period}`}>{String(added)}</DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}
