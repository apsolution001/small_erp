import { canExtendUnpaidPeriod, type OrganizationDetail } from '@erp/shared';
import { Ban, IndianRupee, RotateCcw } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { ConfirmActionButton } from '@/components/document/ConfirmActionButton';
import { ReasonDialog } from '../../components/ReasonDialog';
import { PLATFORM_PATHS } from '../../platform-paths';
import { useSuspendOrganization, useUnsuspendOrganization } from '../organizations.api';
import { ChangeSeatsDialog } from './ChangeSeatsDialog';
import { ExtendPeriodDialog } from './ExtendPeriodDialog';

/**
 * Header actions of one organization: Record payment, Change seats, Extend (while a sign-up trial
 * or a free period runs, or after it ended for an organization that never paid: the shared
 * `canExtendUnpaidPeriod`, the same rule the API applies; owner 2026-12-16), and Suspend (with a
 * reason) or Unsuspend. Suspended = nobody in the organization can log in (owner 2026-12-15).
 */
export function OrganizationActions({ detail }: { detail: OrganizationDetail }) {
  const { organization, subscription } = detail;
  const suspend = useSuspendOrganization(organization.id);
  const unsuspend = useUnsuspendOrganization(organization.id);

  return (
    <>
      <Button asChild>
        <Link to={PLATFORM_PATHS.recordPayment(organization.id)}>
          <IndianRupee />
          Record payment
        </Link>
      </Button>
      <ChangeSeatsDialog
        organizationId={organization.id}
        seats={subscription.seats}
        inFreePeriod={subscription.status === 'free'}
      />
      {canExtendUnpaidPeriod(subscription) && (
        <ExtendPeriodDialog
          organizationId={organization.id}
          trialKind={subscription.trialKind}
          endsOn={subscription.trialEndsOn}
        />
      )}
      {subscription.suspendedAt === null ? (
        <ReasonDialog
          destructive
          icon={<Ban />}
          texts={{
            action: 'Suspend',
            pending: 'Suspending…',
            title: `Suspend ${organization.name}?`,
            description:
              'Nobody in this organization can log in until it is unsuspended, and their open sessions stop working. Their data is kept.',
            reasonLabel: 'Reason',
          }}
          onSubmit={(reason) => suspend.mutateAsync(reason)}
        />
      ) : (
        <ConfirmActionButton
          icon={<RotateCcw />}
          texts={{
            action: 'Unsuspend',
            pending: 'Unsuspending…',
            title: `Unsuspend ${organization.name}?`,
            description:
              'Its users can log in again. What they may do follows the subscription status (trial or free, paid, grace or expired).',
          }}
          onConfirm={() => unsuspend.mutateAsync()}
        />
      )}
    </>
  );
}
