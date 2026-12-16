/** Columns of the login audit list: module-level, as every DataTable needs stable columns. */
import type { PlatformLoginAuditRow } from '@erp/shared';
import { format } from 'date-fns';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import {
  LoginAuditOrganizationCell,
  LoginAuditResultCell,
  LoginAuditUserCell,
} from './LoginAuditCells';

/** Time to the second: attempts often come seconds apart. */
function formatLoginTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : format(date, 'dd MMM yyyy, HH:mm:ss');
}

const column = dataTableColumnHelper<PlatformLoginAuditRow>();

export const LOGIN_AUDIT_COLUMNS = column.columns([
  column.accessor('createdAt', {
    header: 'Time',
    cell: (info) => formatLoginTime(info.getValue()),
  }),
  column.display({
    id: 'user',
    header: 'User',
    cell: (info) => <LoginAuditUserCell row={info.row.original} />,
  }),
  column.display({
    id: 'organization',
    header: 'Organization',
    cell: (info) => <LoginAuditOrganizationCell row={info.row.original} />,
  }),
  column.display({
    id: 'result',
    header: 'Result',
    cell: (info) => <LoginAuditResultCell row={info.row.original} />,
  }),
  column.accessor('ip', {
    header: 'IP',
    cell: (info) => info.getValue() ?? '—',
  }),
  column.accessor('device', {
    header: 'Device',
    cell: (info) => info.getValue() ?? '—',
  }),
]);
