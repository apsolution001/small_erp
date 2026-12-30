/**
 * What the master admin reads from INSIDE an organization (users with their role, record counts),
 * always through a read-only tenant transaction (platform-common/tenant-reads.ts): `roles` and the
 * business tables have FORCE RLS.
 *
 * Record counts only (owner 2026-12-15: the platform never sees business records): one
 * `count(*)` per kind of record, in ONE statement. Document headers and masters are counted, never
 * their lines.
 */
import type { OrganizationRecordCount } from '@erp/shared';
import { asc, eq, sql, type AnyColumn } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  customers,
  deliveryChallans,
  goodsReceipts,
  items,
  leads,
  payments,
  productionEntries,
  projects,
  purchaseBills,
  purchaseOrders,
  purchaseReturns,
  quotations,
  receipts,
  roles,
  salesInvoices,
  salesOrders,
  salesReturns,
  stockAdjustments,
  stockTransfers,
  suppliers,
  user,
  warehouses,
} from '../../../db/schema/index.js';

interface CountedTable {
  key: string;
  label: string;
  table: PgTable;
  companyId: AnyColumn;
}

/** Each table's own creation time, by its column name (every counted table has one). */
const CREATED_AT = sql.identifier('created_at');

/** The records counted on the organization page, in display order. */
const COUNTED: readonly CountedTable[] = [
  { key: 'customers', label: 'Customers', table: customers, companyId: customers.companyId },
  { key: 'suppliers', label: 'Suppliers', table: suppliers, companyId: suppliers.companyId },
  { key: 'items', label: 'Items', table: items, companyId: items.companyId },
  { key: 'warehouses', label: 'Warehouses', table: warehouses, companyId: warehouses.companyId },
  { key: 'leads', label: 'Leads', table: leads, companyId: leads.companyId },
  { key: 'projects', label: 'Projects', table: projects, companyId: projects.companyId },
  { key: 'quotations', label: 'Quotations', table: quotations, companyId: quotations.companyId },
  {
    key: 'salesOrders',
    label: 'Sales orders',
    table: salesOrders,
    companyId: salesOrders.companyId,
  },
  {
    key: 'deliveryChallans',
    label: 'Delivery challans',
    table: deliveryChallans,
    companyId: deliveryChallans.companyId,
  },
  {
    key: 'salesInvoices',
    label: 'Sales invoices',
    table: salesInvoices,
    companyId: salesInvoices.companyId,
  },
  {
    key: 'salesReturns',
    label: 'Sales returns',
    table: salesReturns,
    companyId: salesReturns.companyId,
  },
  {
    key: 'purchaseOrders',
    label: 'Purchase orders',
    table: purchaseOrders,
    companyId: purchaseOrders.companyId,
  },
  {
    key: 'goodsReceipts',
    label: 'Goods receipts',
    table: goodsReceipts,
    companyId: goodsReceipts.companyId,
  },
  {
    key: 'purchaseBills',
    label: 'Purchase bills',
    table: purchaseBills,
    companyId: purchaseBills.companyId,
  },
  {
    key: 'purchaseReturns',
    label: 'Purchase returns',
    table: purchaseReturns,
    companyId: purchaseReturns.companyId,
  },
  { key: 'payments', label: 'Payments made', table: payments, companyId: payments.companyId },
  { key: 'receipts', label: 'Receipts', table: receipts, companyId: receipts.companyId },
  {
    key: 'productionEntries',
    label: 'Production entries',
    table: productionEntries,
    companyId: productionEntries.companyId,
  },
  {
    key: 'stockAdjustments',
    label: 'Stock adjustments',
    table: stockAdjustments,
    companyId: stockAdjustments.companyId,
  },
  {
    key: 'stockTransfers',
    label: 'Stock transfers',
    table: stockTransfers,
    companyId: stockTransfers.companyId,
  },
];

/** How many records of each kind the tenant's organization has, and how many since `since`. */
export async function countRecords(t: TenantTx, since: Date): Promise<OrganizationRecordCount[]> {
  const columns = sql.join(
    COUNTED.flatMap((entry) => {
      const own = sql`from ${entry.table} where ${entry.companyId} = ${t.companyId}`;
      return [
        sql`(select count(*)::int ${own}) as ${sql.identifier(entry.key)}`,
        sql`(select count(*)::int ${own} and ${CREATED_AT} >= ${since.toISOString()}::timestamptz) as ${sql.identifier(`${entry.key}_recent`)}`,
      ];
    }),
    sql`, `,
  );
  const rows = await t.tx.execute<Record<string, number>>(sql`select ${columns}`);
  const counts = rows[0];
  if (!counts) throw new Error('The record count query returned no row');
  return COUNTED.map((entry) => ({
    key: entry.key,
    label: entry.label,
    count: counts[entry.key] ?? 0,
    recent: counts[`${entry.key}_recent`] ?? 0,
  }));
}

export interface TenantUserRow {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  roleName: string;
}

/** Every user of the tenant's organization with their role name, by name. */
export function findOrganizationUsers(t: TenantTx): Promise<TenantUserRow[]> {
  return t.tx
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      isActive: user.isActive,
      mustChangePassword: user.mustChangePassword,
      roleName: roles.name,
    })
    .from(user)
    .innerJoin(roles, eq(roles.id, user.roleId))
    .where(eq(user.companyId, t.companyId))
    .orderBy(asc(sql`lower(${user.name})`), asc(user.id));
}
