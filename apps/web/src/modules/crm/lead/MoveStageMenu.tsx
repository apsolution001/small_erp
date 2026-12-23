import type { LeadStage } from '@erp/shared';
import { ArrowRightLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { activeLeadStages } from '../lead-stage/lead-stage-display';

/**
 * "Move to…" menu: the company's other ACTIVE stages in pipeline order, Won and Lost last (no
 * drag-and-drop). Used on board cards and the lead's View page; wrap it in
 * `<Can permission="crm.lead.edit">`.
 */
export function MoveStageMenu({
  name,
  stageId,
  stages,
  pending,
  disabled = false,
  onMove,
  size = 'sm',
}: {
  /** The lead's title or person, for the button's accessible name. */
  name: string;
  /** The stage the lead is in now (left out of the menu). */
  stageId: string;
  /** Every stage of the company (`useStages()`); only the active ones are offered. */
  stages: readonly LeadStage[];
  /** True while this lead is being moved. */
  pending: boolean;
  /** True while another card is being moved (one move at a time). */
  disabled?: boolean;
  onMove: (stageId: string) => void;
  size?: 'sm' | 'default';
}) {
  const targets = activeLeadStages(stages).filter((stage) => stage.id !== stageId);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={size}
          disabled={pending || disabled || targets.length === 0}
          aria-label={`Move ${name} to another stage`}
        >
          <ArrowRightLeft />
          {pending ? 'Moving…' : 'Move to…'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuGroup>
          {targets.map((stage) => (
            <DropdownMenuItem
              key={stage.id}
              onSelect={() => {
                onMove(stage.id);
              }}
            >
              {stage.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
