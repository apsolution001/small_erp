/**
 * Opportunity (pipeline) business rules:
 * - exactly one of a lead or a customer (the shared schema refuses both / neither; the database
 *   check `opportunities_one_party_ck` is the second net);
 * - a NEWLY selected lead must be a lead of the same company that is NOT converted: a converted
 *   lead's opportunity belongs to its customer (field error `lead_converted` naming it);
 * - a NEWLY selected customer must be an active customer of the same company, and a NEWLY selected
 *   owner an active user of the same company (`assertActiveReferences`). Keeping a saved value is
 *   always allowed, so old opportunities stay editable;
 * - stage WON or LOST sets `closed_at` to now; moving back to an open stage clears it; saving
 *   without a stage change keeps the saved `closed_at`;
 * - every change is audited in the same transaction; another company's id is "not found" (404).
 */
import {
  type Opportunity,
  type opportunityInputSchema,
  type OpportunityStage,
  type OptionsResponse,
} from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findCustomerReference } from '../../masters/customer/customer.repo.js';
import {
  allOpportunities,
  findLeadReference,
  findOpportunity,
  findUserReference,
  insertOpportunity,
  listOpportunities,
  opportunityOptions,
  updateOpportunity,
  type OpportunityExportQuery,
  type OpportunityListQuery,
  type OpportunityRow,
  type OpportunityValues,
} from './opportunity.repo.js';

const ENTITY = 'opportunity';
const NOT_FOUND = 'This opportunity was not found. It may have been removed.';
/** Lead status set by "Convert to customer" (contract `leadStatusSchema`). */
const CONVERTED = 'CONVERTED';

/** A parsed (validated) opportunity body. */
export type OpportunityData = z.output<typeof opportunityInputSchema>;

/** Stages that close an opportunity. */
const CLOSED_STAGES: ReadonlySet<OpportunityStage> = new Set(['WON', 'LOST']);

export function isClosedStage(stage: OpportunityStage): boolean {
  return CLOSED_STAGES.has(stage);
}

/**
 * `closed_at` after a save: null for an open stage; for WON / LOST the saved time when the stage
 * did not change, else `now` (a new close, including WON ↔ LOST).
 */
export function closedAtFor(
  stage: OpportunityStage,
  before: { stage: OpportunityStage; closedAt: Date | null } | null,
  now: Date,
): Date | null {
  if (!isClosedStage(stage)) return null;
  if (before?.stage === stage && before.closedAt !== null) return before.closedAt;
  return now;
}

/**
 * A money string as Postgres prints numeric(15,2): no leading zeros, two decimals
 * (`'007.5'` → `'7.50'`). The input is already validated by `moneySchema`.
 */
export function normaliseMoney(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  return `${BigInt(whole).toString()}.${fraction.padEnd(2, '0')}`;
}

export function toOpportunity(row: OpportunityRow): Opportunity {
  return {
    id: row.id,
    title: row.title,
    lead:
      row.leadId !== null && row.leadPersonName !== null
        ? { id: row.leadId, personName: row.leadPersonName }
        : null,
    customer:
      row.customerId !== null && row.customerCode !== null && row.customerName !== null
        ? { id: row.customerId, code: row.customerCode, name: row.customerName }
        : null,
    stage: row.stage,
    expectedValue: row.expectedValue,
    expectedCloseDate: row.expectedCloseDate,
    owner: { id: row.ownerId, name: row.ownerName },
    notes: row.notes,
    closedAt: row.closedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toValues(
  input: OpportunityData,
  before: OpportunityRow | null,
  now: Date,
): OpportunityValues {
  return {
    title: input.title,
    leadId: input.leadId,
    customerId: input.customerId,
    stage: input.stage,
    expectedValue: normaliseMoney(input.expectedValue),
    expectedCloseDate: input.expectedCloseDate,
    ownerId: input.ownerId,
    notes: input.notes,
    closedAt: closedAtFor(input.stage, before, now),
  };
}

/**
 * Checks lead, customer and owner. Unknown / other company / inactive references are reported
 * together first; a converted lead is reported once those pass.
 */
async function assertReferences(
  t: TenantTx,
  values: OpportunityValues,
  before: OpportunityRow | null,
): Promise<void> {
  await assertActiveReferences([
    {
      path: 'leadId',
      label: 'Lead',
      id: values.leadId,
      savedId: before?.leadId,
      // A lead has no active / inactive flag; conversion is checked below.
      load: async (id) => {
        const lead = await findLeadReference(t, id);
        return lead && { isActive: true, display: lead.personName };
      },
    },
    {
      path: 'customerId',
      label: 'Customer',
      id: values.customerId,
      savedId: before?.customerId,
      load: (id) => findCustomerReference(t, id),
    },
    {
      path: 'ownerId',
      label: 'Owner',
      id: values.ownerId,
      savedId: before?.ownerId,
      load: (id) => findUserReference(t, id),
    },
  ]);
  if (values.leadId === null || values.leadId === before?.leadId) return;
  const lead = await findLeadReference(t, values.leadId);
  if (lead?.status === CONVERTED) {
    const customer =
      lead.convertedCustomerCode === null ? 'a customer' : `customer ${lead.convertedCustomerCode}`;
    throw fieldErrors([
      {
        path: 'leadId',
        code: 'lead_converted',
        message: `Lead ${lead.personName} is already converted to ${customer}. Choose the customer instead.`,
      },
    ]);
  }
}

async function existing(t: TenantTx, id: string): Promise<OpportunityRow> {
  const row = await findOpportunity(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, id: string): Promise<OpportunityRow> {
  const row = await findOpportunity(t, id);
  if (!row) throw new Error(`Opportunity ${id} vanished inside its own transaction`);
  return row;
}

export async function listOpportunityPage(
  ctx: ServiceContext,
  query: OpportunityListQuery,
): Promise<ListPage<Opportunity>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listOpportunities(t, query));
  return { ...page, items: page.items.map(toOpportunity) };
}

/** The opportunity dropdown (any signed-in user of the company; e.g. the quotation form). */
export function listOpportunityOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => opportunityOptions(t, query));
}

export async function getOpportunity(ctx: ServiceContext, id: string): Promise<Opportunity> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findOpportunity(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toOpportunity(row);
}

export function createOpportunity(
  ctx: ServiceContext,
  input: OpportunityData,
): Promise<Opportunity> {
  const values = toValues(input, null, new Date());
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await assertReferences(t, values, null);
    const id = await insertOpportunity(t, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.opportunity.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(values),
    });
    return toOpportunity(await reread(t, id));
  });
}

export function updateOpportunityRecord(
  ctx: ServiceContext,
  id: string,
  input: OpportunityData,
): Promise<Opportunity> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    const values = toValues(input, before, new Date());
    await assertReferences(t, values, before);
    const changes = changedFields(before, values);
    if (!changes) return toOpportunity(before);
    await updateOpportunity(t, id, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.opportunity.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return toOpportunity(await reread(t, id));
  });
}

/** Moves a card on the pipeline board. Same stage: no change, no audit row. */
export function moveOpportunityStage(
  ctx: ServiceContext,
  id: string,
  stage: OpportunityStage,
): Promise<Opportunity> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.stage === stage) return toOpportunity(before);
    const values = { stage, closedAt: closedAtFor(stage, before, new Date()) };
    await updateOpportunity(t, id, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.opportunity.stage',
      entityType: ENTITY,
      entityId: id,
      changes: changedFields(before, values),
    });
    return toOpportunity(await reread(t, id));
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportOpportunities(
  ctx: ServiceContext,
  query: OpportunityExportQuery,
): Promise<OpportunityRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allOpportunities(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.opportunity.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          stage: query.stage ?? null,
          ownerId: query.ownerId ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
