import { SETUP_STEPS, type SetupStep } from '@erp/shared';
import { CircleCheck, Circle } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import type { SetupLink } from '../setup-step-links';

/** One step of "Getting started": done or open, with the links that do it. */
export function SetupStepRow({
  step,
  done,
  note,
  links,
}: {
  step: SetupStep;
  done: boolean;
  note: string | null;
  links: readonly SetupLink[];
}) {
  const Icon = done ? CircleCheck : Circle;

  return (
    <li className="flex flex-wrap items-center gap-2">
      <Icon aria-hidden className="size-4 text-muted-foreground" />
      <span className={done ? 'text-muted-foreground line-through' : undefined}>
        {SETUP_STEPS[step]}
      </span>
      <span className="sr-only">{done ? 'Done' : 'Open'}</span>
      {note !== null && <span className="text-sm text-muted-foreground">{note}</span>}
      <span className="ml-auto flex gap-2">
        {links.map((link) => (
          <Button key={link.to} asChild variant="outline" size="sm">
            <Link to={link.to}>{link.label}</Link>
          </Button>
        ))}
      </span>
    </li>
  );
}
