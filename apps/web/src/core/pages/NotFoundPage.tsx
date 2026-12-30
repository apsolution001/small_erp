import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { HOME_PATH } from '../auth/auth-redirects';

export function NotFoundPage() {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">Page not found</h1>
      <p className="text-muted-foreground">This page does not exist or was moved.</p>
      <Button asChild>
        <Link to={HOME_PATH}>Go to home</Link>
      </Button>
    </div>
  );
}
