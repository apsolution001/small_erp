import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { HOME_PATH } from '../auth/auth-redirects';

/** Shown in place of a screen or action the user's role does not allow (403). */
export function ForbiddenPage() {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">No access</h1>
      <p className="text-muted-foreground">
        Your role does not allow this page. Ask your company admin if you need it.
      </p>
      <Button asChild>
        <Link to={HOME_PATH}>Go to home</Link>
      </Button>
    </div>
  );
}
