import { SystemStatusCard } from '../health/SystemStatusCard';

export function HomePage() {
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">Welcome to Small ERP</h1>
        <p className="text-muted-foreground">
          The project is set up. Modules (masters, CRM, sales, purchase, inventory, accounts) are
          added one by one.
        </p>
      </div>
      <SystemStatusCard />
    </div>
  );
}
