/**
 * How lead stages are shown and offered: the kind's label and badge look, the stages a user may
 * choose, and the stage a new lead gets. Pure, unit-testable.
 */
import {
  LEAD_STAGE_KINDS,
  type LeadStage,
  type LeadStageKind,
  type LeadStageRef,
} from '@erp/shared';
import type { SelectOption } from '@/core/forms/select-options';

export type LeadStageBadgeVariant = 'outline' | 'secondary' | 'default' | 'destructive';

/** Open stages are quiet; Won stands out; Lost reads as closed-bad. */
export function leadStageBadgeVariant(kind: LeadStageKind): LeadStageBadgeVariant {
  switch (kind) {
    case 'OPEN':
      return 'secondary';
    case 'WON':
      return 'default';
    case 'LOST':
      return 'destructive';
  }
}

/** `OPEN` → "Open". */
export function leadStageKindLabel(kind: LeadStageKind): string {
  return LEAD_STAGE_KINDS[kind];
}

/** The stages that may be chosen (form, filter, "Move to", board columns), in pipeline order. */
export function activeLeadStages(stages: readonly LeadStage[]): LeadStage[] {
  return stages.filter((stage) => stage.isActive);
}

/** The stage a new lead gets when none is chosen: the first active OPEN stage (`null` if none). */
export function firstOpenStage(stages: readonly LeadStage[]): LeadStage | null {
  return stages.find((stage) => stage.isActive && stage.kind === 'OPEN') ?? null;
}

/**
 * Stage options of a form or filter: the active stages, plus `current` when it is no longer
 * active (so a saved lead still shows its stage), marked "(inactive)".
 */
export function leadStageOptions(
  stages: readonly LeadStage[],
  current: LeadStageRef | null = null,
): SelectOption[] {
  const options = activeLeadStages(stages).map((stage) => ({ value: stage.id, label: stage.name }));
  if (current !== null && !options.some((option) => option.value === current.id)) {
    options.push({ value: current.id, label: `${current.name} (inactive)` });
  }
  return options;
}
