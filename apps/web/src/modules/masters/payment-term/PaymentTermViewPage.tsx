import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { paymentTermApi, paymentTermPaths } from './payment-term.api';

/** `/masters/payment-terms/:id`: one payment term, with Edit and Deactivate / Activate. */
export function PaymentTermViewPage() {
  const id = useRecordId();
  const query = paymentTermApi.useRecord(id);
  const setActive = paymentTermApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={paymentTermPaths.list}
        backLabel="All payment terms"
      />
    );
  }
  const term = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={term.name}
        badges={<ActiveBadge isActive={term.isActive} />}
        actions={
          <>
            <Can permission="masters.paymentTerm.deactivate">
              <ActiveToggleButton
                entity="payment term"
                recordName={term.name}
                isActive={term.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="masters.paymentTerm.edit">
              <Button asChild>
                <Link to={paymentTermPaths.edit(term.id)}>
                  <Pencil />
                  Edit
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Name">{term.name}</DetailItem>
            <DetailItem label="Days">{term.days}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={term.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(term.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(term.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
