/**
 * Lead stage queries (contract `crm/lead-stages.ts`). Every function takes a `TenantTx` and ALSO
 * filters by `t.companyId`; RLS on `lead_stages` (migration 0049) is the second net.
 *
 * Pipeline order is `sort_order` (1, 2, 3 …: the OPEN stages, then WON, then LOST), with the id as
 * the tie-break so two equal orders never swap between reads. `lockCompanyStages` locks every stage
 * row of the company, so two concurrent writes that renumber the pipeline run one after the other.
 */
import type { LeadStageKind } from '@erp/shared';
import { and, asc, count, eq, or, sql } from 'drizzle-orm';
import { leads, leadStages } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** Unique index behind "this stage name is already used" (any case). */
export const LEAD_STAGE_NAME_UNIQUE = 'lead_stages_company_name_uq';

export interface LeadStageRow {
  id: string;
  name: string;
  kind: LeadStageKind;
  sortOrder: number;
  isActive: boolean;
  isQuotationStage: boolean;
}

export interface LeadStageWithCount extends LeadStageRow {
  leadCount: number;
}

const columns = {
  id: leadStages.id,
  name: leadStages.name,
  // `lead_stages_kind_ck` keeps this inside the contract's kinds.
  kind: sql<LeadStageKind>`${leadStages.kind}`,
  sortOrder: leadStages.sortOrder,
  isActive: leadStages.isActive,
  isQuotationStage: leadStages.isQuotationStage,
};

const inCompany = (t: TenantTx) => eq(leadStages.companyId, t.companyId);
const pipelineOrder = [asc(leadStages.sortOrder), asc(leadStages.id)];

/** Every stage of the company in pipeline order, with how many leads are in each. */
export function listLeadStagesWithCounts(t: TenantTx): Promise<LeadStageWithCount[]> {
  const counts = t.tx
    .select({ stageId: leads.stageId, total: count().as('total') })
    .from(leads)
    .where(eq(leads.companyId, t.companyId))
    .groupBy(leads.stageId)
    .as('lead_counts');
  return t.tx
    .select({ ...columns, leadCount: sql<number>`coalesce(${counts.total}, 0)::int` })
    .from(leadStages)
    .leftJoin(counts, eq(counts.stageId, leadStages.id))
    .where(inCompany(t))
    .orderBy(...pipelineOrder);
}

/** Every stage of the company in pipeline order, locked until the transaction ends. */
export function lockCompanyStages(t: TenantTx): Promise<LeadStageRow[]> {
  return t.tx
    .select(columns)
    .from(leadStages)
    .where(inCompany(t))
    .orderBy(...pipelineOrder)
    .for('update');
}

/** One stage of the company (any kind, active or not), or null. */
export async function findLeadStage(t: TenantTx, id: string): Promise<LeadStageRow | null> {
  const [row] = await t.tx
    .select(columns)
    .from(leadStages)
    .where(and(inCompany(t), eq(leadStages.id, id)));
  return row ?? null;
}

/** The first active OPEN stage (where a lead without a chosen stage starts), or null. */
export async function findFirstOpenStage(t: TenantTx): Promise<LeadStageRow | null> {
  const [row] = await t.tx
    .select(columns)
    .from(leadStages)
    .where(and(inCompany(t), eq(leadStages.kind, 'OPEN'), eq(leadStages.isActive, true)))
    .orderBy(...pipelineOrder)
    .limit(1);
  return row ?? null;
}

/**
 * The company's quotation stage (null when none is marked) and the stage `currentId`, read in ONE
 * statement so a concurrent reorder can never mix the old and the new `sort_order`.
 */
export async function findQuotationStageAnd(
  t: TenantTx,
  currentId: string,
): Promise<{ quotation: LeadStageRow | null; current: LeadStageRow | null }> {
  const rows = await t.tx
    .select(columns)
    .from(leadStages)
    .where(and(inCompany(t), or(leadStages.isQuotationStage, eq(leadStages.id, currentId))));
  return {
    quotation: rows.find((row) => row.isQuotationStage) ?? null,
    current: rows.find((row) => row.id === currentId) ?? null,
  };
}

export async function insertLeadStage(
  t: TenantTx,
  values: { name: string; kind: LeadStageKind; sortOrder: number },
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(leadStages)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: leadStages.id });
  if (!row) throw new Error('Lead stage insert returned no row');
  return row.id;
}

export async function updateLeadStage(
  t: TenantTx,
  id: string,
  values: Partial<{
    name: string;
    sortOrder: number;
    isActive: boolean;
    isQuotationStage: boolean;
  }>,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(leadStages)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(leadStages.id, id)))
    .returning({ id: leadStages.id });
  if (updated.length === 0) throw new Error(`Lead stage ${id} vanished inside its own transaction`);
}

/**
 * Writes `sort_order` 1, 2, 3 … in the order of `ids`, touching only the stages whose number
 * changes. The caller holds `lockCompanyStages` and passes every stage of the company.
 */
export async function renumberLeadStages(
  t: TenantTx,
  current: readonly LeadStageRow[],
  ids: readonly string[],
  userId: string,
): Promise<void> {
  const saved = new Map(current.map((stage) => [stage.id, stage.sortOrder]));
  for (const [index, id] of ids.entries()) {
    const sortOrder = index + 1;
    if (saved.get(id) !== sortOrder) await updateLeadStage(t, id, { sortOrder }, userId);
  }
}
