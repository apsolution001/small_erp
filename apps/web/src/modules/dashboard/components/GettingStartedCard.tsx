import { SETUP_STEP_KEYS, type SetupProgress } from '@erp/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { hasPermission } from '@/core/permissions/permissions';
import { hideGettingStarted, isGettingStartedHidden } from '../getting-started-hidden';
import { useSetupProgress } from '../setup-progress.api';
import { setupLinks } from '../setup-step-links';
import { SetupStepRow } from './SetupStepRow';

function SetupStepList({ progress }: { progress: SetupProgress }) {
  const session = useAuthenticatedSession();
  const seats = session.subscription?.seats ?? 1;
  const planNote = `Your plan has ${seats === 1 ? '1 user' : `${String(seats)} users`}.`;

  return (
    <ul className="flex flex-col gap-3">
      {SETUP_STEP_KEYS.map((step) => {
        const done = progress.steps[step];
        const links = done
          ? []
          : setupLinks(step, progress.seatsFull, (key) => hasPermission(session, key));
        const note = !done && step === 'team' && progress.seatsFull ? planNote : null;
        return <SetupStepRow key={step} step={step} done={done} note={note} links={links} />;
      })}
    </ul>
  );
}

function CompanyGettingStarted({ companyId }: { companyId: string }) {
  const [hidden, setHidden] = useState(() => isGettingStartedHidden(companyId));
  const progress = useSetupProgress();

  // Loading or failed: nothing, the dashboard itself must not be held up by this card.
  if (hidden || progress.data === undefined || progress.isError) return null;
  const done = SETUP_STEP_KEYS.filter((step) => progress.data.steps[step]).length;
  if (done === SETUP_STEP_KEYS.length) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Getting started</CardTitle>
        <CardDescription>
          {done} of {SETUP_STEP_KEYS.length} done
        </CardDescription>
        <CardAction>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              hideGettingStarted(companyId);
              setHidden(true);
            }}
          >
            Hide
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <SetupStepList progress={progress.data} />
      </CardContent>
    </Card>
  );
}

/** The setup checklist of a new organization, above the dashboard's widgets. */
export function GettingStartedCard() {
  const session = useAuthenticatedSession();
  if (!hasPermission(session, 'masters.company.view')) return null;
  return <CompanyGettingStarted key={session.company.id} companyId={session.company.id} />;
}
