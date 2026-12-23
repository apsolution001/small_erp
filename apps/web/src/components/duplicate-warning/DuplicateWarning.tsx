import type { DuplicateMatch } from '@erp/shared';
import { TriangleAlert } from 'lucide-react';
import { Fragment } from 'react';
import { Link } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useLinkWithReturnTo } from '@/core/navigation/use-return-to';
import { duplicateMatchLabel, duplicateMatchPath } from './duplicate-matches';

/**
 * "Already used by: …" under a mobile / email input, or nothing when no one else uses it. A hint
 * only: saving is never blocked (one person may run two businesses with the same number). Each
 * name opens that record with `?returnTo=` this page, so its Back comes here again.
 */
export function DuplicateWarning({
  id,
  matches,
}: {
  /** Lets the input point at the hint (`aria-describedby`). */
  id?: string | undefined;
  matches: readonly DuplicateMatch[];
}) {
  if (matches.length === 0) return null;
  return <DuplicateWarningAlert id={id} matches={matches} />;
}

function DuplicateWarningAlert({
  id,
  matches,
}: {
  id: string | undefined;
  matches: readonly DuplicateMatch[];
}) {
  const linkBack = useLinkWithReturnTo();
  return (
    // A status, not an alert: it must not interrupt the user typing in the next field.
    <Alert id={id} role="status">
      <TriangleAlert />
      <AlertDescription>
        <p>
          Already used by:{' '}
          {matches.map((match, index) => (
            <Fragment key={`${match.type}:${match.id}`}>
              {index > 0 && ', '}
              <Link to={linkBack(duplicateMatchPath(match))}>{duplicateMatchLabel(match)}</Link>
            </Fragment>
          ))}
        </p>
      </AlertDescription>
    </Alert>
  );
}
