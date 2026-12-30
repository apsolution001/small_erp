import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { SubscriptionStatusBadge } from '../components/SubscriptionStatusBadge';
import { PLATFORM_PATHS } from '../platform-paths';
import { OrganizationActions } from './components/OrganizationActions';
import { OrganizationAutoRenewalCard } from './components/OrganizationAutoRenewalCard';
import { OrganizationAuditCard } from './components/OrganizationAuditCard';
import { OrganizationEmailUsageCard } from './components/OrganizationEmailUsageCard';
import { OrganizationPaymentsCard } from './components/OrganizationPaymentsCard';
import { OrganizationSessionsCard } from './components/OrganizationSessionsCard';
import { OrganizationUsersCard } from './components/OrganizationUsersCard';
import { OrganizationUsageCard } from './components/OrganizationUsageCard';
import { RecordCountsCard } from './components/RecordCountsCard';
import { SubscriptionSummaryCard } from './components/SubscriptionSummaryCard';
import { useOrganization } from './organizations.api';

/**
 * `/platform/organizations/:id`: one organization as the platform may see it: details,
 * subscription, users, record COUNTS, emails sent, payments (receipts, cancel) and the platform audit; actions
 * Record payment, Change seats, Extend (trial or free period), Suspend / Unsuspend.
 */
export function OrganizationViewPage() {
  const id = useRecordId();
  const query = useOrganization(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={PLATFORM_PATHS.organizations}
        backLabel="All organizations"
      />
    );
  }
  const detail = query.data;
  const { organization } = detail;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={organization.name}
        description={`Signed up ${formatDateTime(organization.createdAt)}`}
        badges={<SubscriptionStatusBadge status={detail.subscription.status} />}
        actions={<OrganizationActions detail={detail} />}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Organization</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList>
              <DetailItem label="Name">{organization.name}</DetailItem>
              <DetailItem label="GSTIN">{organization.gstin}</DetailItem>
              <DetailItem label="Address">{organization.address}</DetailItem>
              <DetailItem label="City">{organization.city}</DetailItem>
              <DetailItem label="State code">{organization.stateCode}</DetailItem>
              <DetailItem label="PIN code">{organization.pincode}</DetailItem>
              <DetailItem label="Phone">{organization.phone}</DetailItem>
              <DetailItem label="Email">{organization.email}</DetailItem>
            </DetailList>
          </CardContent>
        </Card>
        <SubscriptionSummaryCard subscription={detail.subscription} />
      </div>
      <OrganizationUsageCard detail={detail} />
      {detail.autoRenewal !== null && (
        <OrganizationAutoRenewalCard
          organizationId={organization.id}
          renewal={detail.autoRenewal}
        />
      )}
      <OrganizationUsersCard organizationId={organization.id} users={detail.users} />
      <OrganizationSessionsCard organizationId={organization.id} />
      <RecordCountsCard counts={detail.recordCounts} />
      <OrganizationEmailUsageCard organizationId={organization.id} />
      <OrganizationPaymentsCard organizationId={organization.id} />
      <OrganizationAuditCard organizationId={organization.id} />
    </div>
  );
}
