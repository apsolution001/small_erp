/**
 * Cells of the login audit list (columns: login-audit-columns.tsx). The cells that filter
 * (organization name → organization filter, user → search by their email) write the URL
 * themselves, so the module-level columns need nothing from the page.
 */
import {
  LOGIN_AUDIT_RESULTS,
  type LoginAuditResult,
  type PlatformLoginAuditRow,
} from '@erp/shared';
import { ExternalLink } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { writeUrlFilters } from '@/components/document/document-list';
import { PLATFORM_PATHS } from '../platform-paths';
import type { LoginAuditUrlFilter } from './login-audit.api';

const RESULT_BADGES: Readonly<Record<LoginAuditResult, 'secondary' | 'destructive' | 'outline'>> = {
  success: 'secondary',
  failed: 'destructive',
  locked: 'destructive',
  logout: 'outline',
};

/** Shown for the team's own logins in the Organization column. */
const TEAM_LABEL = 'Cipherverse team';
const UNKNOWN_EMAIL_LABEL = 'Unknown email';

/** Sets URL filters of the list (back to page 1), keeping the rest of the URL. */
function useSetUrlFilters() {
  const [, setParams] = useSearchParams();
  return useCallback(
    (changes: Readonly<Partial<Record<LoginAuditUrlFilter, string | null>>>) => {
      setParams((current) => writeUrlFilters(current, changes));
    },
    [setParams],
  );
}

/** Name and email of the account (or the typed email of an unknown one); click = search by it. */
export function LoginAuditUserCell({ row }: { row: PlatformLoginAuditRow }) {
  const setFilters = useSetUrlFilters();
  const email = row.user?.email ?? row.typedEmail;
  if (email === null) {
    // Rows written before 2026-12-16 kept only a fingerprint of an unknown email.
    return <Badge variant="outline">{UNKNOWN_EMAIL_LABEL}</Badge>;
  }
  const search = () => {
    setFilters({ search: email });
  };
  if (row.user === null) {
    return (
      <div className="flex items-center gap-2">
        <Button variant="link" title="Show this email's logins" onClick={search}>
          {email}
        </Button>
        <Badge variant="outline">{UNKNOWN_EMAIL_LABEL}</Badge>
      </div>
    );
  }
  return (
    <Button variant="link" title="Show this user's logins" onClick={search}>
      {row.user.name}
      <span className="text-muted-foreground">{row.user.email}</span>
    </Button>
  );
}

/** Organization name (click = filter by it) + a link to its page; the team for team rows. */
export function LoginAuditOrganizationCell({ row }: { row: PlatformLoginAuditRow }) {
  const setFilters = useSetUrlFilters();
  if (row.source === 'team') return <Badge variant="secondary">{TEAM_LABEL}</Badge>;
  const organization = row.organization;
  // An organization login with an email that matches no account belongs to no organization.
  if (organization === null) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex items-center">
      <Button
        variant="link"
        title="Show this organization's logins"
        onClick={() => {
          setFilters({ companyId: organization.id });
        }}
      >
        {organization.name}
      </Button>
      <Button variant="ghost" size="icon-xs" asChild>
        <Link
          to={PLATFORM_PATHS.organization(organization.id)}
          aria-label={`Open ${organization.name}`}
          title="Open the organization"
        >
          <ExternalLink />
        </Link>
      </Button>
    </div>
  );
}

/** Result badge, with the reason (or what happened) under it. */
export function LoginAuditResultCell({ row }: { row: PlatformLoginAuditRow }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={RESULT_BADGES[row.result]}>{LOGIN_AUDIT_RESULTS[row.result]}</Badge>
      {row.result !== 'logout' && (
        <span className="text-xs text-muted-foreground">{row.reasonLabel}</span>
      )}
    </div>
  );
}
