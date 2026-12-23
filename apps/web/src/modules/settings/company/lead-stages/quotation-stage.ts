/**
 * The company's quotation stage: the OPEN stage a lead moves to when a quotation is created for
 * it. Pure, unit-testable.
 */
import type { LeadStage } from '@erp/shared';
import type { SelectOption } from '@/core/forms/select-options';
import { leadStageOptions } from '@/modules/crm/lead-stage/lead-stage-display';
import { openStages } from './lead-stage-order';

/** The dropdown's value for "no quotation stage" (an empty value would show the placeholder). */
export const NO_QUOTATION_STAGE = 'none';

/** The marked stage, active or not; `null` when leads are not moved. */
export function quotationStage(stages: readonly LeadStage[]): LeadStage | null {
  return stages.find((stage) => stage.isQuotationStage) ?? null;
}

/**
 * "Do not move the lead", then the active OPEN stages in pipeline order. A marked stage that is
 * inactive is listed too, as "Proposal (inactive)", so the saved choice is never blank.
 */
export function quotationStageOptions(stages: readonly LeadStage[]): SelectOption[] {
  return [
    { value: NO_QUOTATION_STAGE, label: 'Do not move the lead' },
    ...leadStageOptions(openStages(stages), quotationStage(stages)),
  ];
}
