/**
 * Lead rules (CRM contract `crm/crm.ts`; owner 2026-12-23: a lead is ONE deal, Odoo style):
 * - a lead is in one of the company's own stages (`lead_stages`). Create without a stage → the
 *   first active OPEN stage; an update without a stage keeps the saved one. A NEWLY chosen stage
 *   must be an ACTIVE stage of the company (keeping the saved one is always allowed);
 * - entering a WON / LOST stage stamps `closed_at` (kept while it stays in that stage), moving back
 *   to an OPEN stage clears it. The board moves a card with `moveLeadStage` (same rules);
 * - a lead is for a new person OR an existing customer: a NEWLY chosen customer must be an active
 *   customer of the same company, and once a lead has a customer it never changes (field error
 *   `customer_fixed` on `customerId`);
 * - the assignee, when NEWLY selected, must be an active user of the same company
 *   (`assertActiveReferences`, one error listing every bad field);
 * - "Convert to customer" (only a lead WITHOUT a customer) creates the customer with the Customer
 *   API's own rules and links it to the lead, in ONE transaction; the stage does not change and
 *   the lead stays editable. The customer's `contactPersons` (the lead's own person as a new
 *   primary line plus the lead's other people WITH their ids) are saved in that transaction: the
 *   lead's people listed are MOVED to the customer; the ones the user removed stay on the lead;
 * - the lead's other contact persons are typed in its own form and saved with it
 *   (`syncContactPersons`, owner LEAD: never primary, never deleted); a save that changes only the
 *   people still saves them. GET / create / update answer `leadDetailSchema`;
 * - every change is audited in its own transaction; another company's id is "not found" (404).
 */
import type {
  CustomerDetail,
  Lead,
  LeadDetail,
  leadInputSchema,
  LeadStageKind,
  OptionsResponse,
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
  insertCustomerRecord,
  savingCustomerCode,
  validCustomerValues,
  type CustomerData,
} from '../../masters/customer/customer.service.js';
import { normaliseMoney } from '../../masters/project/project.service.js';
import { findUserReference } from '../../settings/users/users.repo.js';
import { loadContactPersons, syncContactPersons } from '../contact/contact-persons.js';
import { findFirstOpenStage, findLeadStage } from '../lead-stage/lead-stage.repo.js';
import {
  allLeads,
  findLead,
  insertLead,
  leadOptions,
  listLeads,
  updateLead,
  type LeadExportQuery,
  type LeadListQuery,
  type LeadRow,
  type LeadValues,
} from './lead.repo.js';

const ENTITY = 'lead';
const NOT_FOUND = 'This lead was not found. It may have been removed.';

/** A parsed (validated) lead body. */
export type LeadData = z.output<typeof leadInputSchema>;

export interface ConvertedLead {
  lead: Lead;
  customer: CustomerDetail;
}

interface ChosenStage {
  id: string;
  kind: LeadStageKind;
}

export function toLead(row: LeadRow): Lead {
  return {
    id: row.id,
    title: row.title,
    personName: row.personName,
    companyName: row.companyName,
    mobile: row.mobile,
    email: row.email,
    source: row.source,
    stage: { id: row.stageId, name: row.stageName, kind: row.stageKind },
    customer:
      row.customerId !== null && row.customerCode !== null && row.customerName !== null
        ? { id: row.customerId, code: row.customerCode, name: row.customerName }
        : null,
    expectedValue: row.expectedValue,
    expectedCloseDate: row.expectedCloseDate,
    assignedTo:
      row.assignedTo !== null && row.assignedToName !== null
        ? { id: row.assignedTo, name: row.assignedToName }
        : null,
    notes: row.notes,
    closedAt: row.closedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * `closed_at` after a save: null in an OPEN stage; in WON / LOST the saved time when the stage did
 * not change, else `now` (a new close, including WON ↔ LOST).
 */
export function closedAtFor(
  stage: ChosenStage,
  before: Pick<LeadRow, 'stageId' | 'closedAt'> | null,
  now: Date,
): Date | null {
  if (stage.kind === 'OPEN') return null;
  if (before?.stageId === stage.id && before.closedAt !== null) return before.closedAt;
  return now;
}

/** The columns a save stores, once the stage is known. */
export function toLeadValues(
  input: LeadData,
  stage: ChosenStage,
  before: LeadRow | null,
  now: Date,
): LeadValues {
  return {
    title: input.title,
    personName: input.personName,
    companyName: input.companyName,
    mobile: input.mobile,
    email: input.email,
    source: input.source,
    stageId: stage.id,
    customerId: input.customerId,
    expectedValue: normaliseMoney(input.expectedValue),
    expectedCloseDate: input.expectedCloseDate,
    assignedTo: input.assignedToId,
    notes: input.notes,
    closedAt: closedAtFor(stage, before, now),
  };
}

async function existing(t: TenantTx, id: string): Promise<LeadRow> {
  const row = await findLead(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, id: string): Promise<LeadRow> {
  const row = await findLead(t, id);
  if (!row) throw new Error(`Lead ${id} vanished inside its own transaction`);
  return row;
}

/** A lead's customer is fixed once set: any other value (or none) is a field error. */
function assertCustomerKept(before: LeadRow | null, customerId: string | null): void {
  const saved = before?.customerId ?? null;
  if (saved === null || saved === customerId) return;
  const code = before?.customerCode ?? null;
  const customer = code === null ? '' : ` ${code}`;
  throw fieldErrors([
    {
      path: 'customerId',
      code: 'customer_fixed',
      message: `This lead is for customer${customer}. Its customer can't be changed.`,
    },
  ]);
}

/**
 * The stage a save uses: the chosen one, else the saved one (update), else the first active OPEN
 * stage (create). Checks the stage, customer and assignee together (one error for every field).
 */
async function checkReferences(
  t: TenantTx,
  input: LeadData,
  before: LeadRow | null,
): Promise<ChosenStage> {
  assertCustomerKept(before, input.customerId);
  const { stageId } = input;
  const stage =
    stageId !== null && stageId !== before?.stageId ? await findLeadStage(t, stageId) : null;
  await assertActiveReferences([
    {
      path: 'stageId',
      label: 'Stage',
      id: input.stageId,
      savedId: before?.stageId,
      load: () => Promise.resolve(stage && { isActive: stage.isActive, display: stage.name }),
    },
    {
      path: 'customerId',
      label: 'Customer',
      id: input.customerId,
      savedId: before?.customerId,
      load: (id) => findCustomerReference(t, id),
    },
    {
      path: 'assignedToId',
      label: 'User',
      id: input.assignedToId,
      savedId: before?.assignedTo,
      load: (id) => findUserReference(t, id),
    },
  ]);
  if (stage) return { id: stage.id, kind: stage.kind };
  return before ? { id: before.stageId, kind: before.stageKind } : startStage(t);
}

/** Where a new lead without a chosen stage starts. */
async function startStage(t: TenantTx): Promise<ChosenStage> {
  const stage = await findFirstOpenStage(t);
  if (stage) return { id: stage.id, kind: stage.kind };
  throw new AppError(
    'not_allowed',
    'There is no active open stage. Activate one in Company settings → CRM, then try again.',
  );
}

export async function listLeadPage(
  ctx: ServiceContext,
  query: LeadListQuery,
): Promise<ListPage<Lead>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listLeads(t, query));
  return { ...page, items: page.items.map(toLead) };
}

export function listLeadOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => leadOptions(t, query));
}

/** A lead row with its other (active) contact persons. */
async function withPeople(t: TenantTx, row: LeadRow): Promise<LeadDetail> {
  const contactPersons = await loadContactPersons(t, { type: 'LEAD', id: row.id });
  return { ...toLead(row), contactPersons };
}

export function getLead(ctx: ServiceContext, id: string): Promise<LeadDetail> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findLead(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    return withPeople(t, row);
  });
}

export function createLead(ctx: ServiceContext, input: LeadData): Promise<LeadDetail> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const stage = await checkReferences(t, input, null);
    const values = toLeadValues(input, stage, null, new Date());
    const id = await insertLead(t, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.lead.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(values),
    });
    await syncContactPersons(t, ctx.scope, { type: 'LEAD', id }, input.contactPersons);
    return withPeople(t, await reread(t, id));
  });
}

/**
 * Full update (the body is the whole lead, people included). The lead row is written and audited
 * only when one of its own fields changed; the people are saved either way.
 */
export function updateLeadRecord(
  ctx: ServiceContext,
  id: string,
  input: LeadData,
): Promise<LeadDetail> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    const stage = await checkReferences(t, input, before);
    const values = toLeadValues(input, stage, before, new Date());
    const changes = changedFields(before, values);
    if (changes) {
      await updateLead(t, id, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'crm.lead.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
    }
    await syncContactPersons(t, ctx.scope, { type: 'LEAD', id }, input.contactPersons);
    return withPeople(t, changes ? await reread(t, id) : before);
  });
}

/**
 * Moves a card on the pipeline board (`crm.lead.stage`). The new stage must be an active stage of
 * the company; the same stage is no change and writes no audit row.
 */
export function moveLeadStage(ctx: ServiceContext, id: string, stageId: string): Promise<Lead> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.stageId === stageId) return toLead(before);
    const stage = await findLeadStage(t, stageId);
    await assertActiveReferences([
      {
        path: 'stageId',
        label: 'Stage',
        id: stageId,
        load: () => Promise.resolve(stage && { isActive: stage.isActive, display: stage.name }),
      },
    ]);
    if (!stage) throw new Error('Stage passed its reference check but was not loaded');
    const values = { stageId, closedAt: closedAtFor(stage, before, new Date()) };
    await updateLead(t, id, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.lead.stage',
      entityType: ENTITY,
      entityId: id,
      changes: changedFields(before, values),
    });
    return toLead(await reread(t, id));
  });
}

function assertConvertible(row: LeadRow): void {
  if (row.customerId === null) return;
  const customer = row.customerCode === null ? '' : ` ${row.customerCode}`;
  throw new AppError(
    'not_allowed',
    `This lead is already for customer${customer}, so it can't be converted again.`,
  );
}

/**
 * "Convert to customer": the customer (Customer API rules, audited `masters.customer.create`)
 * and the lead's link to it (audited `crm.lead.convert`) commit or roll back together. The lead
 * row is locked first, so two conversions of one lead cannot both succeed. The customer's people
 * listed WITH a lead person's id are moved from the lead (`adoptFromLeadId`). The caller has
 * checked both `crm.lead.edit` and `masters.customer.create`.
 */
export function convertLead(
  ctx: ServiceContext,
  id: string,
  input: CustomerData,
): Promise<ConvertedLead> {
  const values = validCustomerValues(input);
  return savingCustomerCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      assertConvertible(await existing(t, id));
      const customer = await insertCustomerRecord(t, ctx.scope, values, input.contactPersons, {
        adoptFromLeadId: id,
      });
      await updateLead(t, id, { customerId: customer.id }, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'crm.lead.convert',
        entityType: ENTITY,
        entityId: id,
        changes: { customerId: { from: null, to: customer.id } },
      });
      return { lead: toLead(await reread(t, id)), customer };
    }),
  );
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportLeads(ctx: ServiceContext, query: LeadExportQuery): Promise<LeadRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allLeads(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.lead.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          stageId: query.stageId ?? null,
          stageKind: query.stageKind ?? null,
          source: query.source ?? null,
          assignedToId: query.assignedToId ?? null,
          customerId: query.customerId ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
