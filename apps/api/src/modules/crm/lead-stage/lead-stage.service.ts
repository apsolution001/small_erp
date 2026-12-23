/**
 * Lead stage rules (owner, 2026-12-23, contract `crm/lead-stages.ts`; Company settings → CRM):
 * - every company has its own pipeline: OPEN stages first, then exactly one WON and one LOST,
 *   which are always the last two places and always active (partial unique index on the kind);
 * - a new stage is always OPEN and goes after the last OPEN stage, before Won;
 * - any stage can be renamed; a name is unique per company in any case (field error on `name`);
 * - reordering takes EXACTLY the company's OPEN stage ids (a missing, repeated, extra or other
 *   company's id is a field error on `ids`); Won and Lost keep the last two places;
 * - only OPEN stages are deactivated / activated, and the last active OPEN stage cannot be
 *   deactivated (a new lead needs one). An inactive stage keeps its leads but cannot be chosen;
 * - at most one stage is the QUOTATION STAGE (creating a quotation moves its lead there, see
 *   `lead/lead-quotation-stage.ts`). A newly chosen one must be an OPEN, active stage of the company
 *   (field error on `stageId`); null clears it. Deactivating the marked stage is allowed and keeps
 *   the mark: leads just do not move while it is inactive;
 * - every write locks the company's stages, runs in ONE `withTenant` transaction and writes its
 *   audit row (`crm.leadStage.*`); another company's id is "not found" (404).
 */
import type { LeadStage, LeadStageListResponse } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import {
  insertLeadStage,
  LEAD_STAGE_NAME_UNIQUE,
  listLeadStagesWithCounts,
  lockCompanyStages,
  renumberLeadStages,
  updateLeadStage,
  type LeadStageRow,
  type LeadStageWithCount,
} from './lead-stage.repo.js';

const ENTITY = 'leadStage';
const NOT_FOUND = 'This stage was not found. It may have been removed.';

export function toLeadStage(row: LeadStageWithCount): LeadStage {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    isQuotationStage: row.isQuotationStage,
    leadCount: row.leadCount,
  };
}

function duplicateName(name: string): AppError {
  return fieldErrors([
    {
      path: 'name',
      code: 'duplicate',
      message: `The name "${name}" is already used by another stage. Use a different name.`,
    },
  ]);
}

/** Runs a write; a clash on the name's unique index becomes a field error. */
async function savingName<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, LEAD_STAGE_NAME_UNIQUE)) throw duplicateName(name);
    throw error;
  }
}

/** The pipeline order: OPEN stages in their order, then WON, then LOST. */
export function pipelineIds(openIds: readonly string[], stages: readonly LeadStageRow[]): string[] {
  const closed = (kind: 'WON' | 'LOST') =>
    stages.filter((stage) => stage.kind === kind).map((stage) => stage.id);
  return [...openIds, ...closed('WON'), ...closed('LOST')];
}

const openIdsOf = (stages: readonly LeadStageRow[]): string[] =>
  stages.filter((stage) => stage.kind === 'OPEN').map((stage) => stage.id);

function stageIn(stages: readonly LeadStageRow[], id: string): LeadStageRow {
  const stage = stages.find((row) => row.id === id);
  if (!stage) throw new AppError('not_found', NOT_FOUND);
  return stage;
}

/** One stage of the company with its lead count, as the API answers it. */
async function answer(t: TenantTx, id: string): Promise<LeadStage> {
  const row = (await listLeadStagesWithCounts(t)).find((stage) => stage.id === id);
  if (!row) throw new Error(`Lead stage ${id} vanished inside its own transaction`);
  return toLeadStage(row);
}

async function answerAll(t: TenantTx): Promise<LeadStageListResponse> {
  return { items: (await listLeadStagesWithCounts(t)).map(toLeadStage) };
}

export function listLeadStages(ctx: ServiceContext): Promise<LeadStageListResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, answerAll);
}

/** A new OPEN stage, placed after the last OPEN stage (Won and Lost move down one place). */
export function createLeadStage(ctx: ServiceContext, input: { name: string }): Promise<LeadStage> {
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const stages = await lockCompanyStages(t);
      const openIds = openIdsOf(stages);
      const sortOrder = openIds.length + 1;
      const id = await insertLeadStage(
        t,
        { name: input.name, kind: 'OPEN', sortOrder },
        ctx.scope.userId,
      );
      const created: LeadStageRow = {
        id,
        name: input.name,
        kind: 'OPEN',
        sortOrder,
        isActive: true,
        isQuotationStage: false,
      };
      await renumberLeadStages(
        t,
        [...stages, created],
        pipelineIds([...openIds, id], stages),
        ctx.scope.userId,
      );
      await writeAudit(t.tx, ctx.scope, {
        action: 'crm.leadStage.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields({ name: input.name, kind: 'OPEN', sortOrder }),
      });
      return answer(t, id);
    }),
  );
}

/** Renames a stage of any kind. Same name: no change, no audit row. */
export function renameLeadStage(
  ctx: ServiceContext,
  id: string,
  input: { name: string },
): Promise<LeadStage> {
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = stageIn(await lockCompanyStages(t), id);
      const changes = changedFields(before, { name: input.name });
      if (changes) {
        await updateLeadStage(t, id, { name: input.name }, ctx.scope.userId);
        await writeAudit(t.tx, ctx.scope, {
          action: 'crm.leadStage.update',
          entityType: ENTITY,
          entityId: id,
          changes,
        });
      }
      return answer(t, id);
    }),
  );
}

/** Field error unless `ids` is exactly the company's OPEN stage ids, each once. */
export function assertExactOpenIds(ids: readonly string[], openIds: readonly string[]): void {
  const wanted = new Set(openIds);
  const seen = new Set<string>();
  const exact =
    ids.length === openIds.length &&
    ids.every((id) => {
      if (!wanted.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  if (exact) return;
  throw fieldErrors([
    {
      path: 'ids',
      code: 'stage_order_mismatch',
      message: 'The stages have changed since this page was opened. Reload it and try again.',
    },
  ]);
}

/** New order of the OPEN stages; Won and Lost stay last. Same order: no audit row. */
export function reorderLeadStages(
  ctx: ServiceContext,
  input: { ids: string[] },
): Promise<LeadStageListResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const stages = await lockCompanyStages(t);
    const openIds = openIdsOf(stages);
    assertExactOpenIds(input.ids, openIds);
    const order = pipelineIds(input.ids, stages);
    const changes = changedFields({ order: pipelineIds(openIds, stages) }, { order });
    const renumbered = stages.some((stage, index) => stage.sortOrder !== index + 1);
    if (changes || renumbered) {
      await renumberLeadStages(t, stages, order, ctx.scope.userId);
    }
    if (changes) {
      await writeAudit(t.tx, ctx.scope, {
        action: 'crm.leadStage.reorder',
        entityType: ENTITY,
        changes,
      });
    }
    return answerAll(t);
  });
}

/** Field error on `stageId` unless the chosen stage is the company's own, active and OPEN. */
async function assertCanBeQuotationStage(
  stages: readonly LeadStageRow[],
  stageId: string,
): Promise<void> {
  const stage = stages.find((row) => row.id === stageId);
  await assertActiveReferences([
    {
      path: 'stageId',
      label: 'Stage',
      id: stageId,
      load: () => Promise.resolve(stage ? { isActive: stage.isActive, display: stage.name } : null),
    },
  ]);
  if (!stage || stage.kind === 'OPEN') return;
  throw fieldErrors([
    {
      path: 'stageId',
      code: 'stage_not_open',
      message: `${stage.name} is the ${stage.kind === 'WON' ? 'won' : 'lost'} stage. Choose an open stage.`,
    },
  ]);
}

/**
 * Chooses the stage a lead moves to when a quotation is created for it; null = leads do not move.
 * The same choice changes nothing and writes no audit row.
 */
export function setQuotationStage(
  ctx: ServiceContext,
  input: { stageId: string | null },
): Promise<LeadStageListResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const stages = await lockCompanyStages(t);
    const from = stages.find((stage) => stage.isQuotationStage)?.id ?? null;
    const to = input.stageId;
    if (from === to) return answerAll(t);
    if (to !== null) await assertCanBeQuotationStage(stages, to);
    // The old mark goes first: `lead_stages_company_quotation_uq` allows one per company.
    if (from !== null) {
      await updateLeadStage(t, from, { isQuotationStage: false }, ctx.scope.userId);
    }
    if (to !== null) await updateLeadStage(t, to, { isQuotationStage: true }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.leadStage.quotationStage',
      entityType: ENTITY,
      changes: { quotationStageId: { from, to } },
    });
    return answerAll(t);
  });
}

function assertOpen(stage: LeadStageRow, doing: 'deactivate' | 'activate'): void {
  if (stage.kind === 'OPEN') return;
  throw new AppError(
    'not_allowed',
    `${stage.name} is the ${stage.kind === 'WON' ? 'won' : 'lost'} stage, so it is always active and can't be ${doing}d.`,
  );
}

function assertNotLastOpen(stages: readonly LeadStageRow[], stage: LeadStageRow): void {
  const othersActive = stages.some(
    (row) => row.kind === 'OPEN' && row.isActive && row.id !== stage.id,
  );
  if (othersActive) return;
  throw new AppError(
    'not_allowed',
    `${stage.name} is the last active open stage. New leads start in an open stage, so keep at least one active.`,
  );
}

/** Deactivates (`isActive: false`) or activates an OPEN stage. No change: no audit row. */
export function setLeadStageActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<LeadStage> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const stages = await lockCompanyStages(t);
    const before = stageIn(stages, id);
    assertOpen(before, isActive ? 'activate' : 'deactivate');
    if (before.isActive !== isActive) {
      if (!isActive) assertNotLastOpen(stages, before);
      await updateLeadStage(t, id, { isActive }, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: isActive ? 'crm.leadStage.activate' : 'crm.leadStage.deactivate',
        entityType: ENTITY,
        entityId: id,
        changes: { isActive: { from: before.isActive, to: isActive } },
      });
    }
    return answer(t, id);
  });
}
