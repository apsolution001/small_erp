/**
 * Creating a quotation for a lead moves the lead to the company's quotation stage (owner,
 * 2026-12-23, contract `crm/lead-stages.ts`):
 * - forward only: a lead already at or past that stage, or Won / Lost, stays where it is;
 * - no marked stage, or an inactive one: the lead stays where it is;
 * - it is a system effect of saving the quotation: it runs in the caller's transaction (both commit
 *   or roll back together) and does not need `crm.lead.edit`. The audit row is the board's own
 *   `crm.lead.stage`, so the lead's timeline shows the move.
 */
import { writeAudit } from '../../../core/audit/audit.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { findQuotationStageAnd } from '../lead-stage/lead-stage.repo.js';
import { lockLeadStage, updateLead } from './lead.repo.js';

/** The caller has checked that `leadId` is a lead of the company. */
export async function moveLeadToQuotationStage(
  t: TenantTx,
  scope: ServiceContext['scope'],
  leadId: string,
): Promise<void> {
  const lead = await lockLeadStage(t, leadId);
  if (!lead) throw new Error(`Lead ${leadId} vanished inside its own transaction`);
  const { quotation, current } = await findQuotationStageAnd(t, lead.stageId);
  if (!quotation?.isActive || current?.kind !== 'OPEN') return;
  if (current.sortOrder >= quotation.sortOrder) return;
  // Open stage to open stage: `closed_at` is null and stays null.
  await updateLead(t, leadId, { stageId: quotation.id }, scope.userId);
  await writeAudit(t.tx, scope, {
    action: 'crm.lead.stage',
    entityType: 'lead',
    entityId: leadId,
    changes: { stageId: { from: current.id, to: quotation.id } },
  });
}
