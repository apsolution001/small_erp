import { Skeleton } from '@/components/ui/skeleton';
import { AuthLayout } from '../AuthLayout';

/** Shown while the first session check runs, so no page renders for the wrong state. */
export function SessionLoading() {
  return (
    <AuthLayout>
      <div className="flex flex-col gap-3" role="status" aria-label="Loading">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-48" />
      </div>
    </AuthLayout>
  );
}
