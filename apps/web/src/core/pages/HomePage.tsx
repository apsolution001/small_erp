import { SystemStatusCard } from '../health/SystemStatusCard';
import { useAuthenticatedSession } from '../auth/session-context';

/** `/`: a short welcome and the system status (the home page is only reachable when signed in). */
export function HomePage() {
  const { user, company } = useAuthenticatedSession();

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">Welcome, {user.name}</h1>
        <p className="text-muted-foreground">
          You are working in {company.name}. Open a screen from the menu to get started.
        </p>
      </div>
      <SystemStatusCard />
    </div>
  );
}
