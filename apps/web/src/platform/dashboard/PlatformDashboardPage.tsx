import {
  AT_RISK_DAYS,
  ONLINE_WINDOW_MINUTES,
  SUBSCRIPTION_STATUSES,
  type SubscriptionStatus,
} from '@erp/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { SubscriptionStatusBadge } from '../components/SubscriptionStatusBadge';
import { SecurityAlertsBanner } from '../login-audit/SecurityAlertsBanner';
import { PLATFORM_PATHS } from '../platform-paths';
import { usePlatformDashboard } from './dashboard.api';

const STATUS_ORDER = Object.keys(SUBSCRIPTION_STATUSES) as SubscriptionStatus[];

/** A platform list filtered by one subscription status (`?status=trial`). */
const withStatus = (path: string, status: SubscriptionStatus) =>
  `${path}?${new URLSearchParams({ status }).toString()}`;

/**
 * `/platform`: today's security alerts, if any, and the numbers the team checks every day: users
 * online, organizations by status, paying seats, money received this month, renewals due in the next 7 days, trials ending and free periods ending (both
 * in the next 7 days). Counts only; never an organization's business data.
 */
export function PlatformDashboardPage() {
  const query = usePlatformDashboard();

  if (query.data === undefined) {
    return <PageQueryState query={query} backTo={PLATFORM_PATHS.home} backLabel="Dashboard" />;
  }
  const data = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Dashboard"
        description={`SAKH organizations and subscriptions on ${formatDate(data.today)}.`}
      />
      <SecurityAlertsBanner />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          title="Users online now"
          value={String(data.usersOnline.users)}
          description={`Active in the last ${String(ONLINE_WINDOW_MINUTES)} minutes, in ${String(data.usersOnline.organizations)} organization(s).`}
          to={PLATFORM_PATHS.organizations}
          linkLabel="See by organization"
        />
        <StatCard
          title="At risk"
          value={String(data.atRisk)}
          description={`Organizations nobody used for ${String(AT_RISK_DAYS)} days or more.`}
          to={`${PLATFORM_PATHS.organizations}?health=at_risk`}
          linkLabel="See them"
        />
        <StatCard
          title="Paying seats"
          value={String(data.payingSeats)}
          description="Users paid for by active organizations and those in grace."
        />
        <StatCard
          title="Money this month (incl. GST)"
          value={formatAmount(data.moneyThisMonth.amount)}
          description={`${String(data.moneyThisMonth.payments)} payment(s) received in ${data.moneyThisMonth.month}.`}
          to={PLATFORM_PATHS.payments}
          linkLabel="All payments"
        />
        <StatCard
          title="Due in 7 days"
          value={String(data.dueInSevenDays)}
          description="Paid periods ending in the next 7 days, and organizations in grace."
          to={PLATFORM_PATHS.due}
          linkLabel="Due list"
        />
        <StatCard
          title="Trials ending"
          value={String(data.trialsEndingInSevenDays)}
          description="Sign-up trials ending in the next 7 days."
          to={withStatus(PLATFORM_PATHS.due, 'trial')}
          linkLabel="See trials"
        />
        <StatCard
          title="Free ending"
          value={String(data.freeEndingInSevenDays)}
          description="Free periods given by Cipherverse ending in the next 7 days."
          to={withStatus(PLATFORM_PATHS.due, 'free')}
          linkLabel="See free periods"
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Organizations by status</CardTitle>
          <CardDescription>{data.organizations.total} organization(s) in total.</CardDescription>
          <CardAction>
            <Button variant="outline" asChild>
              <Link to={PLATFORM_PATHS.organizations}>All organizations</Link>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {STATUS_ORDER.map((status) => (
              <Button key={status} variant="outline" asChild>
                <Link
                  to={withStatus(PLATFORM_PATHS.organizations, status)}
                  aria-label={`${SUBSCRIPTION_STATUSES[status]}: ${String(data.organizations.byStatus[status])}`}
                >
                  <SubscriptionStatusBadge status={status} />
                  {data.organizations.byStatus[status]}
                </Link>
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({
  title,
  value,
  description,
  to,
  linkLabel,
}: {
  title: string;
  value: string;
  description: ReactNode;
  to?: string;
  linkLabel?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className="text-2xl">{value}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">{description}</p>
        {to !== undefined && (
          <Button variant="link" asChild>
            <Link to={to}>{linkLabel}</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
