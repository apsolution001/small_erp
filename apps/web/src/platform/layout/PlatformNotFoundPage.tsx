import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { PLATFORM_PATHS } from '../platform-paths';

/** An unknown `/platform/…` page (the organization app's 404 links to the wrong home). */
export function PlatformNotFoundPage() {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">Page not found</h1>
      <p className="text-muted-foreground">This page does not exist or was moved.</p>
      <Button asChild>
        <Link to={PLATFORM_PATHS.home}>Go to the dashboard</Link>
      </Button>
    </div>
  );
}
