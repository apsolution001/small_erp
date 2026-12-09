import type { FollowUp } from '@erp/shared';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { followUpTypeLabel } from './follow-up.api';
import { FollowUpDue, FollowUpStatusBadge } from './FollowUpBadges';

const column = dataTableColumnHelper<FollowUp>();

/** `Lead: Amit Shah` or `Customer: CUS-0001 — Shree Traders`. */
export function followUpPartyLabel(followUp: Pick<FollowUp, 'lead' | 'customer'>): string {
  if (followUp.lead !== null) return `Lead: ${followUp.lead.personName}`;
  if (followUp.customer !== null) {
    return `Customer: ${followUp.customer.code} — ${followUp.customer.name}`;
  }
  return '';
}

// Column ids are the server's sort names (dueAt, type, status).
const due = column.accessor('dueAt', {
  header: 'Due',
  cell: (info) => <FollowUpDue followUp={info.row.original} />,
});
const type = column.accessor('type', {
  header: 'Type',
  cell: (info) => followUpTypeLabel(info.getValue()),
});
const party = column.accessor((followUp) => followUpPartyLabel(followUp), {
  id: 'party',
  header: 'Lead / customer',
});
const assignedTo = column.accessor((followUp) => followUp.assignedTo.name, {
  id: 'assignedTo',
  header: 'Assigned to',
});
const status = column.accessor('status', {
  header: 'Status',
  cell: (info) => <FollowUpStatusBadge status={info.getValue()} />,
});

/** The Follow-ups list. */
export const FOLLOW_UP_COLUMNS = column.columns([due, type, party, assignedTo, status]);

/** A lead's or customer's own follow-ups (the party is the page itself). */
export const PARTY_FOLLOW_UP_COLUMNS = column.columns([due, type, assignedTo, status]);
