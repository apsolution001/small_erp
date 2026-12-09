import { Link, Outlet } from 'react-router';
import { Separator } from '@/components/ui/separator';

/**
 * Starter app frame: header + page. The full ERP shell (sidebar with modules, company switcher,
 * user menu) replaces this when the first module and login land.
 */
export function AppLayout() {
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-14 items-center px-6">
        <Link to="/" className="font-heading text-lg font-semibold">
          Small ERP
        </Link>
      </header>
      <Separator />
      <main className="flex-1 p-6">
        <Outlet />
      </main>
    </div>
  );
}
