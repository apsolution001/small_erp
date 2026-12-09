import type { OpportunityStage } from '@erp/shared';
import { ArrowRightLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { STAGES, stageLabel } from './opportunity-display';

/**
 * "Move to…" menu: the other stages of the pipeline (no drag-and-drop). Used on board cards and
 * the View page; wrap it in `<Can permission="crm.opportunity.edit">`.
 */
export function MoveStageMenu({
  title,
  stage,
  pending,
  disabled = false,
  onMove,
  size = 'sm',
}: {
  /** The opportunity's title, for the button's accessible name. */
  title: string;
  stage: OpportunityStage;
  /** True while this opportunity is being moved. */
  pending: boolean;
  /** True while another card is being moved (one move at a time). */
  disabled?: boolean;
  onMove: (stage: OpportunityStage) => void;
  size?: 'sm' | 'default';
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={size}
          disabled={pending || disabled}
          aria-label={`Move ${title} to another stage`}
        >
          <ArrowRightLeft />
          {pending ? 'Moving…' : 'Move to…'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuGroup>
          {STAGES.filter((other) => other !== stage).map((other) => (
            <DropdownMenuItem
              key={other}
              onSelect={() => {
                onMove(other);
              }}
            >
              {stageLabel(other)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
