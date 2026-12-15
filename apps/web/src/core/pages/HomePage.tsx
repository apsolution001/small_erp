import { lazy, Suspense } from 'react';
import { DashboardSkeleton } from '@/modules/dashboard/components/DashboardSkeleton';
import { useAuthenticatedSession } from '../auth/session-context';
import { PageHeader } from '../page/PageHeader';

// The grid and chart libraries load only with the dashboard, not with every page of the app.
const DashboardBoard = lazy(async () => ({
  default: (await import('@/modules/dashboard/DashboardBoard')).DashboardBoard,
}));

/**
 * `/` (only reachable when signed in): a short welcome, the user's dashboard of widgets
 * (`modules/dashboard`).
 */
export function HomePage() {
  const { user, company } = useAuthenticatedSession();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`Welcome, ${user.name}`}
        description={`You are working in ${company.name}.`}
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <DashboardBoard />
      </Suspense>
    </div>
  );
}
