import { USAGE_DAYS, type OrganizationRecordCount } from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DetailItem, DetailList } from '@/core/page/DetailList';

/**
 * How many records of each kind the organization has. Counts only: the platform never shows an
 * organization's business records (owner decision 2026-12-15).
 */
export function RecordCountsCard({ counts }: { counts: readonly OrganizationRecordCount[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Records</CardTitle>
        <CardDescription>How much the organization uses SAKH. Counts only.</CardDescription>
      </CardHeader>
      <CardContent>
        {counts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No records yet.</p>
        ) : (
          <DetailList>
            {counts.map((count) => (
              <DetailItem key={count.key} label={count.label}>
                {count.recent === 0
                  ? String(count.count)
                  : `${String(count.count)} (${String(count.recent)} in the last ${String(USAGE_DAYS)} days)`}
              </DetailItem>
            ))}
          </DetailList>
        )}
      </CardContent>
    </Card>
  );
}
