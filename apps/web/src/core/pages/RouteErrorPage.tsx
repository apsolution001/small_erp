import { CircleAlert } from 'lucide-react';
import { useRouteError } from 'react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AuthLayout } from '../auth/AuthLayout';

/**
 * Last-resort page when a route fails to render or its code fails to load (most often: a new
 * version was deployed and an old chunk is gone). Reloading fetches the current version.
 */
export function RouteErrorPage() {
  const error = useRouteError();
  if (import.meta.env.DEV) console.error('[router]', error);

  return (
    <AuthLayout>
      <div className="flex flex-col gap-4">
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Something went wrong</AlertTitle>
          <AlertDescription>
            This page could not be shown. Reload to load the latest version of Small ERP.
          </AlertDescription>
        </Alert>
        <Button
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload
        </Button>
      </div>
    </AuthLayout>
  );
}
