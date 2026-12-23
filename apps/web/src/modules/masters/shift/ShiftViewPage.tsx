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
import { shiftApi, shiftPaths } from './shift.api';

/** `/masters/shifts/:id`: one shift, with Edit and Deactivate / Activate. */
export function ShiftViewPage() {
  const id = useRecordId();
  const query = shiftApi.useRecord(id);
  const setActive = shiftApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={shiftPaths.list}
        backLabel="All shifts"
      />
    );
  }
  const shift = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={shift.name}
        badges={<ActiveBadge isActive={shift.isActive} />}
        actions={
          <>
            <Can permission="masters.shift.deactivate">
              <ActiveToggleButton
                entity="shift"
                recordName={shift.name}
                isActive={shift.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="masters.shift.edit">
              <Button asChild>
                <Link to={shiftPaths.edit(shift.id)}>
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
            <DetailItem label="Name">{shift.name}</DetailItem>
            <DetailItem label="Start time">{shift.startTime}</DetailItem>
            <DetailItem label="End time">{shift.endTime}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={shift.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(shift.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(shift.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
