/**
 * Duplicate mobile / email warning (contract `masters/contact-duplicates.ts`, owner 2026-12-23):
 * who in the session's company already uses a mobile or email. A warning only: nothing here ever
 * blocks a save (one person may run two businesses with two GSTINs and the same mobile / email).
 *
 * - ONE tenant transaction; the company comes from the session only.
 * - Only the kinds the user may view are searched, so a hidden kind is never named: customers
 *   `masters.customer.view`, suppliers `masters.supplier.view`, leads `crm.lead.view`, contact
 *   persons `crm.contact.view` (Admin sees all). A contact person names its owner, as the Contact
 *   persons list does for a `crm.contact.view` user.
 * - No mobile and no email (empty or invalid: the shared schema turns both into null) → empty
 *   answer without a query. A null field is never looked up.
 * - `excludeType` + `excludeId` together exclude the record being edited (and the people a
 *   customer / supplier / lead owns); one of them alone excludes nothing.
 * - Per field, every kind answers its best `MAX_DUPLICATE_MATCHES` rows; the merged list is sorted
 *   active first, then name, then kind and id (stable answer), and cut to `MAX_DUPLICATE_MATCHES`.
 * - A read: not audited.
 */
import {
  MAX_DUPLICATE_MATCHES,
  type ContactDuplicatesResponse,
  type DuplicateMatch,
  type DuplicateRecordType,
  type PermissionKey,
} from '@erp/shared';
import { hasPermission, type AccessSubject } from '../../../core/auth/auth-context.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  findContactPersonDuplicates,
  findCustomerDuplicates,
  findLeadDuplicates,
  findSupplierDuplicates,
  type DuplicateExclusion,
  type DuplicateField,
  type DuplicateFinder,
} from './contact-duplicates.repo.js';

/** A parsed query (`contactDuplicatesQuerySchema` output). */
export interface ContactDuplicatesQueryData {
  mobile: string | null;
  email: string | null;
  excludeType?: DuplicateRecordType | undefined;
  excludeId?: string | undefined;
}

interface DuplicateSource {
  type: DuplicateRecordType;
  permission: PermissionKey;
  find: DuplicateFinder;
}

/** Every searchable kind, in the order a tie between equal names is broken. */
const DUPLICATE_SOURCES: readonly DuplicateSource[] = [
  { type: 'CUSTOMER', permission: 'masters.customer.view', find: findCustomerDuplicates },
  { type: 'SUPPLIER', permission: 'masters.supplier.view', find: findSupplierDuplicates },
  { type: 'LEAD', permission: 'crm.lead.view', find: findLeadDuplicates },
  { type: 'CONTACT_PERSON', permission: 'crm.contact.view', find: findContactPersonDuplicates },
];

const KIND_ORDER = new Map(DUPLICATE_SOURCES.map((source, index) => [source.type, index]));

/** The kinds this user may view. */
export function visibleDuplicateSources(subject: AccessSubject): DuplicateSource[] {
  return DUPLICATE_SOURCES.filter((source) => hasPermission(subject, source.permission));
}

/** Both exclusion parts, or no exclusion. */
function exclusionOf(query: ContactDuplicatesQueryData): DuplicateExclusion | null {
  const { excludeType, excludeId } = query;
  return excludeType !== undefined && excludeId !== undefined
    ? { type: excludeType, id: excludeId }
    : null;
}

/** Active first, then name (case-insensitive), then kind, then id. */
export function compareMatches(a: DuplicateMatch, b: DuplicateMatch): number {
  if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
  const byName = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (byName !== 0) return byName;
  const byKind = (KIND_ORDER.get(a.type) ?? 0) - (KIND_ORDER.get(b.type) ?? 0);
  if (byKind !== 0) return byKind;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

async function matchesOf(
  t: TenantTx,
  sources: readonly DuplicateSource[],
  field: DuplicateField,
  value: string | null,
  exclude: DuplicateExclusion | null,
): Promise<DuplicateMatch[]> {
  if (value === null) return [];
  const lookup = { field, value, exclude, limit: MAX_DUPLICATE_MATCHES };
  const found: DuplicateMatch[] = [];
  // One after another: the queries share the transaction's single connection.
  for (const source of sources) found.push(...(await source.find(t, lookup)));
  return found.sort(compareMatches).slice(0, MAX_DUPLICATE_MATCHES);
}

export async function findContactDuplicates(
  ctx: ServiceContext,
  subject: AccessSubject,
  query: ContactDuplicatesQueryData,
): Promise<ContactDuplicatesResponse> {
  const sources = visibleDuplicateSources(subject);
  const nothingToFind = query.mobile === null && query.email === null;
  if (nothingToFind || sources.length === 0) return { mobile: [], email: [] };
  const exclude = exclusionOf(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => ({
    mobile: await matchesOf(t, sources, 'mobile', query.mobile, exclude),
    email: await matchesOf(t, sources, 'email', query.email, exclude),
  }));
}
