/**
 * Follow-up rules (CRM contract `crm/crm.ts`, owner field list 2026-12-09):
 * - exactly one of a lead or a customer (contract refine + `follow_ups_one_party_ck`);
 * - the lead must be a lead of the same company; a converted or closed lead is allowed (history);
 * - the customer, when NEWLY selected, must be an active customer of the same company; the
 *   assignee, when NEWLY selected, an active user of the same company (keeping a saved value is
 *   always allowed, as for every reference: `assertActiveReferences`);
 * - status DONE stamps `completed_at` with the time it was marked done (kept while it stays
 *   DONE); PLANNED and CANCELLED clear it;
 * - every change is audited in its own transaction; another company's id is "not found" (404).
 */
import type { FollowUp, followUpInputSchema } from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findCustomerReference } from '../../masters/customer/customer.repo.js';
import { findUserReference } from '../../settings/users/users.repo.js';
import { findLeadReference } from '../lead/lead.repo.js';
import {
  allFollowUps,
  findFollowUp,
  insertFollowUp,
  listFollowUps,
  updateFollowUp,
  type FollowUpExportQuery,
  type FollowUpListQuery,
  type FollowUpRow,
  type FollowUpValues,
} from './follow-up.repo.js';

const ENTITY = 'follow_up';
const NOT_FOUND = 'This activity was not found. It may have been removed.';

/** A parsed (validated) follow-up body. */
export type FollowUpData = z.output<typeof followUpInputSchema>;

/** A joined name that the foreign keys guarantee; missing means broken data, never user input. */
function required<T>(value: T | null, what: string, id: string): T {
  if (value === null) throw new Error(`Follow-up ${id}: ${what} is missing from its join`);
  return value;
}

export function toFollowUp(row: FollowUpRow): FollowUp {
  return {
    id: row.id,
    type: row.type,
    lead:
      row.leadId === null
        ? null
        : { id: row.leadId, personName: required(row.leadPersonName, 'lead', row.id) },
    customer:
      row.customerId === null
        ? null
        : {
            id: row.customerId,
            code: required(row.customerCode, 'customer', row.id),
            name: required(row.customerName, 'customer', row.id),
          },
    dueAt: row.dueAt.toISOString(),
    assignedTo: {
      id: row.assignedTo,
      name: required(row.assignedToName, 'assignee', row.id),
    },
    notes: row.notes,
    status: row.status,
    outcome: row.outcome,
    completedAt: row.completedAt === null ? null : row.completedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The columns a save stores. `completedAt`: DONE keeps the saved stamp when it was already DONE,
 * else stamps `now`; any other status clears it.
 */
export function toFollowUpValues(
  input: FollowUpData,
  now: Date,
  before?: Pick<FollowUpRow, 'status' | 'completedAt'>,
): FollowUpValues {
  let completedAt: Date | null = null;
  if (input.status === 'DONE') {
    completedAt =
      before?.status === 'DONE' && before.completedAt !== null ? before.completedAt : now;
  }
  return {
    type: input.type,
    leadId: input.leadId,
    customerId: input.customerId,
    dueAt: new Date(input.dueAt),
    assignedTo: input.assignedToId,
    notes: input.notes,
    status: input.status,
    outcome: input.outcome,
    completedAt,
  };
}

async function existing(t: TenantTx, id: string): Promise<FollowUpRow> {
  const row = await findFollowUp(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, id: string): Promise<FollowUpRow> {
  const row = await findFollowUp(t, id);
  if (!row) throw new Error(`Follow-up ${id} vanished inside its own transaction`);
  return row;
}

/** Lead (any status), customer (active) and assignee (active); one error listing every field. */
function assertReferences(
  t: TenantTx,
  values: FollowUpValues,
  before?: FollowUpValues,
): Promise<void> {
  return assertActiveReferences([
    {
      path: 'leadId',
      label: 'Lead',
      id: values.leadId,
      savedId: before?.leadId,
      // Leads have no active flag: a converted or closed lead still takes follow-ups (history).
      load: async (id) => {
        const lead = await findLeadReference(t, id);
        return lead ? { isActive: true, display: lead.personName } : null;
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
      path: 'assignedToId',
      label: 'User',
      id: values.assignedTo,
      savedId: before?.assignedTo,
      load: (id) => findUserReference(t, id),
    },
  ]);
}

export async function listFollowUpPage(
  ctx: ServiceContext,
  query: FollowUpListQuery,
): Promise<ListPage<FollowUp>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listFollowUps(t, query));
  return { ...page, items: page.items.map(toFollowUp) };
}

export async function getFollowUp(ctx: ServiceContext, id: string): Promise<FollowUp> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findFollowUp(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toFollowUp(row);
}

export function createFollowUp(ctx: ServiceContext, input: FollowUpData): Promise<FollowUp> {
  const values = toFollowUpValues(input, new Date());
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await assertReferences(t, values);
    const id = await insertFollowUp(t, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.followUp.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(values),
    });
    return toFollowUp(await reread(t, id));
  });
}

export function updateFollowUpRecord(
  ctx: ServiceContext,
  id: string,
  input: FollowUpData,
): Promise<FollowUp> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    const values = toFollowUpValues(input, new Date(), before);
    await assertReferences(t, values, before);
    const changes = changedFields(before, values);
    if (!changes) return toFollowUp(before);
    await updateFollowUp(t, id, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.followUp.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return toFollowUp(await reread(t, id));
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportFollowUps(
  ctx: ServiceContext,
  query: FollowUpExportQuery,
): Promise<FollowUpRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allFollowUps(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.followUp.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          type: query.type ?? null,
          assignedToId: query.assignedToId ?? null,
          leadId: query.leadId ?? null,
          customerId: query.customerId ?? null,
          dueFrom: query.dueFrom ?? null,
          dueTo: query.dueTo ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
