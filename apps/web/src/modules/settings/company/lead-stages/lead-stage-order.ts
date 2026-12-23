/**
 * Reordering the company's OPEN lead stages (Won and Lost are always last and never move). Pure,
 * unit-testable.
 */
import type { LeadStage } from '@erp/shared';

export type MoveDirection = 'up' | 'down';

/** The OPEN stages in pipeline order, inactive ones included (they keep their place). */
export function openStages(stages: readonly LeadStage[]): LeadStage[] {
  return stages.filter((stage) => stage.kind === 'OPEN');
}

/**
 * The body of `PUT /crm/lead-stages/order` after moving one OPEN stage a step: EVERY open stage id
 * in the new order. `null` when the stage cannot move that way (first / last, or not OPEN).
 */
export function moveOpenStage(
  stages: readonly LeadStage[],
  id: string,
  direction: MoveDirection,
): string[] | null {
  const ids = openStages(stages).map((stage) => stage.id);
  const from = ids.indexOf(id);
  if (from === -1) return null;
  const to = direction === 'up' ? from - 1 : from + 1;
  if (to < 0 || to >= ids.length) return null;
  const moved = [...ids];
  const [stageId] = moved.splice(from, 1);
  if (stageId === undefined) return null;
  moved.splice(to, 0, stageId);
  return moved;
}
