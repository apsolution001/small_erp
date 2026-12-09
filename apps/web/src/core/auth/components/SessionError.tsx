import { CircleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { isApiError } from '../../api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '../../forms/server-errors';
import { AuthLayout } from '../AuthLayout';

/** Shown when the session cannot be checked (offline, API down), with a way to try again. */
export function SessionError({
  error,
  isRetrying,
  onRetry,
}: {
  error: unknown;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  return (
    <AuthLayout>
      <div className="flex flex-col gap-4">
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Could not open Small ERP</AlertTitle>
          <AlertDescription>
            {isApiError(error) ? error.message : UNEXPECTED_ERROR_MESSAGE}
          </AlertDescription>
        </Alert>
        <Button onClick={onRetry} disabled={isRetrying}>
          {isRetrying ? 'Trying again…' : 'Try again'}
        </Button>
      </div>
    </AuthLayout>
  );
}
