import { BILLING_INTERVALS, GATEWAY_SUBSCRIPTION_STATUSES, type AutoRenewal } from '@erp/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmActionButton } from '@/components/document/ConfirmActionButton';
import { formatAmount } from '@/components/document/document-format';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { isAutoRenewalLive } from '../organization-auto-renewal';
import { useCancelOrganizationAutoRenewal } from '../organizations.api';

/** The organization's automatic payment, and the switch to turn it off while it is live. */
export function OrganizationAutoRenewalCard({
  organizationId,
  renewal,
}: {
  organizationId: string;
  renewal: AutoRenewal;
}) {
  const cancel = useCancelOrganizationAutoRenewal(organizationId);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Auto-renewal</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        <DetailList>
          <DetailItem label="Status">{GATEWAY_SUBSCRIPTION_STATUSES[renewal.status]}</DetailItem>
          <DetailItem label="Billing">{BILLING_INTERVALS[renewal.interval]}</DetailItem>
          <DetailItem label="Users">{renewal.seats}</DetailItem>
          <DetailItem label="Amount (GST included)">{formatAmount(renewal.totalAmount)}</DetailItem>
        </DetailList>
        {isAutoRenewalLive(renewal) && (
          <ConfirmActionButton
            destructive
            texts={{
              action: 'Turn off auto-renewal',
              pending: 'Turning off…',
              title: 'Turn off auto-renewal?',
              description:
                'No more payments are taken automatically. Their access stays until the date they have paid for. No money is refunded.',
            }}
            onConfirm={() => cancel.mutateAsync()}
          />
        )}
      </CardContent>
    </Card>
  );
}
