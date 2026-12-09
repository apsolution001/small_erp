/**
 * Lead rules (CRM contract `crm/crm.ts`, owner field list 2026-12-09):
 * - a user sets the status by hand to NEW / CONTACTED / QUALIFIED / LOST only (the contract's
 *   `editableLeadStatusSchema`); CONVERTED is set only by "Convert to customer";
 * - a converted lead is read-only: edit and a second conversion answer 409 `not_allowed`;
 * - the assignee, when NEWLY selected, must be an active user of the same company (keeping the
 *   saved one is always allowed, as for every reference: `assertActiveReferences`);
 * - "Convert to customer" creates the customer with the Customer API's own rules (code unique,
 *   GSTIN vs billing state, active payment term) and marks the lead CONVERTED with the new
 *   customer, in ONE transaction: if the customer is refused, the lead stays as it was;
 * - every change is audited in its own transaction; another company's id is "not found" (404).
 */
import type { Customer, Lead, leadInputSchema, OptionsResponse } from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  insertCustomerRecord,
  savingCustomerCode,
  validCustomerValues,
  type CustomerData,
} from '../../masters/customer/customer.service.js';
import { findUserReference } from '../../settings/users/users.repo.js';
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
  customer: Customer;
}

export function toLead(row: LeadRow): Lead {
  return {
    id: row.id,
    personName: row.personName,
    companyName: row.companyName,
    mobile: row.mobile,
    email: row.email,
    source: row.source,
    status: row.status,
    assignedTo:
      row.assignedTo !== null && row.assignedToName !== null
        ? { id: row.assignedTo, name: row.assignedToName }
        : null,
    notes: row.notes,
    convertedCustomer:
      row.convertedCustomerId !== null &&
      row.convertedCustomerCode !== null &&
      row.convertedCustomerName !== null
        ? {
            id: row.convertedCustomerId,
            code: row.convertedCustomerCode,
            name: row.convertedCustomerName,
          }
        : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The columns a save stores. */
export function toLeadValues(input: LeadData): LeadValues {
  return {
    personName: input.personName,
    companyName: input.companyName,
    mobile: input.mobile,
    email: input.email,
    source: input.source,
    status: input.status,
    assignedTo: input.assignedToId,
    notes: input.notes,
  };
}

/** How a converted lead is named in messages: its customer's code, when it can be read. */
function convertedTo(row: LeadRow): string {
  return row.convertedCustomerCode === null ? '' : ` ${row.convertedCustomerCode}`;
}

function assertNotConverted(row: LeadRow, doing: 'edit' | 'convert'): void {
  if (row.status !== 'CONVERTED') return;
  throw new AppError(
    'not_allowed',
    doing === 'edit'
      ? `This lead was converted to customer${convertedTo(row)}, so it can't be changed. Edit the customer instead.`
      : `This lead was already converted to customer${convertedTo(row)}. A lead converts only once.`,
  );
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

function assertAssignee(
  t: TenantTx,
  assignedTo: string | null,
  savedId?: string | null,
): Promise<void> {
  return assertActiveReferences([
    {
      path: 'assignedToId',
      label: 'User',
      id: assignedTo,
      savedId,
      load: (id) => findUserReference(t, id),
    },
  ]);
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

export async function getLead(ctx: ServiceContext, id: string): Promise<Lead> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findLead(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toLead(row);
}

export function createLead(ctx: ServiceContext, input: LeadData): Promise<Lead> {
  const values = toLeadValues(input);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await assertAssignee(t, values.assignedTo);
    const id = await insertLead(t, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.lead.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(values),
    });
    return toLead(await reread(t, id));
  });
}

export function updateLeadRecord(ctx: ServiceContext, id: string, input: LeadData): Promise<Lead> {
  const values = toLeadValues(input);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    assertNotConverted(before, 'edit');
    await assertAssignee(t, values.assignedTo, before.assignedTo);
    const changes = changedFields(before, values);
    if (!changes) return toLead(before);
    await updateLead(t, id, values, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.lead.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return toLead(await reread(t, id));
  });
}

/**
 * "Convert to customer": the customer (Customer API rules, audited `masters.customer.create`)
 * and the lead's CONVERTED status (audited `crm.lead.convert`) commit or roll back together. The
 * lead row is locked first, so two conversions of one lead cannot both succeed. The caller has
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
      const before = await existing(t, id);
      assertNotConverted(before, 'convert');
      const customer = await insertCustomerRecord(t, ctx.scope, values);
      await updateLead(
        t,
        id,
        { status: 'CONVERTED', convertedCustomerId: customer.id },
        ctx.scope.userId,
      );
      await writeAudit(t.tx, ctx.scope, {
        action: 'crm.lead.convert',
        entityType: ENTITY,
        entityId: id,
        changes: {
          status: { from: before.status, to: 'CONVERTED' },
          convertedCustomerId: { from: null, to: customer.id },
        },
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
          status: query.status ?? null,
          source: query.source ?? null,
          assignedToId: query.assignedToId ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
