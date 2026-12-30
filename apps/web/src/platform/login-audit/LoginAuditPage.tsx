import {
  LOGIN_AUDIT_RESULT_FILTERS,
  LOGIN_AUDIT_SOURCES,
  type LoginAuditSourceFilter,
} from '@erp/shared';
import { DataTable } from '@/components/data-table/DataTable';
import { UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { useDocumentList } from '@/components/document/use-document-list';
import { Input } from '@/components/ui/input';
import { recordOptions } from '@/core/forms/select-options';
import { PageHeader } from '@/core/page/PageHeader';
import { ListFilterSelect } from '@/modules/crm/lead/ListFilterSelect';
import { ExportExcelButton } from '../components/ExportExcelButton';
import { LOGIN_AUDIT_COLUMNS } from './login-audit-columns';
import {
  LOGIN_AUDIT_IP_MAX,
  LOGIN_AUDIT_LIST,
  LOGIN_AUDIT_SEARCH_MAX,
  LOGIN_AUDIT_URL_FILTERS,
  organizationOptionsSource,
  useLoginAudit,
} from './login-audit.api';
import { LoginAuditSummaryCards } from './LoginAuditSummaryCards';
import { SecurityAlertsCard } from './SecurityAlertsCard';
import { UrlFilterTextInput } from './UrlFilterTextInput';

const RESULT_OPTIONS = recordOptions(LOGIN_AUDIT_RESULT_FILTERS);
const SOURCE_OPTIONS = recordOptions({
  organization: LOGIN_AUDIT_SOURCES.organization,
  team: LOGIN_AUDIT_SOURCES.team,
});

/**
 * `/platform/login-audit`: every login attempt of every organization's users and of the
 * Cipherverse team, newest first, with today's security alerts and the
 * today / 7 days / 30 days totals on top. Auth events only
 * (no business records). Every filter lives in the URL; without a date range the last 7 days show.
 */
export function LoginAuditPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    LOGIN_AUDIT_LIST,
    LOGIN_AUDIT_URL_FILTERS,
  );
  const rows = useLoginAudit(query);
  const source = (list.state.filters.source ?? 'all') as LoginAuditSourceFilter;
  // The API's default range (the last 7 days) is shown until the user picks dates.
  const from = urlFilters.values.from ?? rows.data?.from ?? '';
  const to = urlFilters.values.to ?? rows.data?.to ?? '';

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Login audit"
        description="Every login attempt of every organization's users and of the Cipherverse team."
        actions={<ExportExcelButton list="loginAudit" query={exportQuery} />}
      />
      <SecurityAlertsCard />
      <LoginAuditSummaryCards source={source} />
      <DataTable
        columns={LOGIN_AUDIT_COLUMNS}
        list={list}
        query={rows}
        hideSearch
        hideStatusFilter
        filters={
          <>
            <Input
              type="date"
              className="w-auto"
              aria-label="From date"
              value={from}
              max={to === '' ? undefined : to}
              onChange={(event) => {
                urlFilters.set({ from: event.target.value });
              }}
            />
            <Input
              type="date"
              className="w-auto"
              aria-label="To date"
              value={to}
              min={from === '' ? undefined : from}
              onChange={(event) => {
                urlFilters.set({ to: event.target.value });
              }}
            />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="companyId"
              source={organizationOptionsSource}
              placeholder="All organizations"
            />
            <ListFilterSelect
              list={list}
              name="result"
              label="Result"
              allLabel="All results"
              options={RESULT_OPTIONS}
            />
            <ListFilterSelect
              list={list}
              name="source"
              label="Whose logins"
              allLabel="Organizations and team"
              options={SOURCE_OPTIONS}
            />
            <UrlFilterTextInput
              value={urlFilters.values.search ?? ''}
              label="User or email"
              placeholder="User or email…"
              maxLength={LOGIN_AUDIT_SEARCH_MAX}
              onChange={(search) => {
                urlFilters.set({ search });
              }}
            />
            <UrlFilterTextInput
              value={urlFilters.values.ip ?? ''}
              label="IP address"
              placeholder="IP address…"
              maxLength={LOGIN_AUDIT_IP_MAX}
              onChange={(ip) => {
                urlFilters.set({ ip });
              }}
            />
          </>
        }
        emptyMessage="No logins in this period."
      />
    </div>
  );
}
