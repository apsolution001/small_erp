/**
 * Where a party's accounts come from, per party type (owner, 2026-12-11: ledger and outstanding are
 * QUERIES over posted documents, no stored ledger). The Party Ledger and Outstanding reports are
 * written against `PartySource`; each party type supplies the SQL of its own documents:
 *
 *   SUPPLIER (now)   opening balance + posted purchase bills (credits) − posted payments incl. TDS
 *                    (debits); balances are PAYABLE (credit − debit)
 *   CUSTOMER (Sales) opening balance + posted sales invoices (debits) − posted receipts (credits);
 *                    RECEIVABLE (debit − credit) — added here, plus `'CUSTOMER'` in the shared
 *                    `REPORT_PARTY_TYPES`, when Sales and Receipts are merged
 *
 * Every fragment filters by `t.companyId` (RLS is the second net) and joins only same-company rows.
 * Column contract of each fragment is documented on its function; dates are `date`, money `numeric`.
 */
import type { ReportPartyType } from '@erp/shared';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import { paymentAllocations, payments, purchaseBills, suppliers } from '../../db/schema/index.js';

export interface ReportParty {
  id: string;
  code: string;
  name: string;
}

export interface PartySource {
  /** PAYABLE: balance = credit − debit; RECEIVABLE: debit − credit. */
  readonly nature: 'PAYABLE' | 'RECEIVABLE';
  /** "Supplier" — used in messages. */
  readonly label: string;
  /** The party of this company (any status: history stays readable), or null. */
  findParty(t: TenantTx, id: string): Promise<ReportParty | null>;
  /**
   * Every ledger entry of one party: `entry_date date, entry_type text, kind_order int,
   * document_id uuid, number text, reference text, debit numeric, credit numeric, tds numeric,
   * row_key uuid`.
   */
  ledgerEntries(t: TenantTx, partyId: string): SQL;
  /**
   * Open items (balance > 0) of one or every party: `party_id uuid, party_code text,
   * party_name text, entry_type text, document_id uuid, number text, reference text,
   * document_date date, due_date date, total numeric, paid numeric, row_key uuid`.
   */
  openItems(t: TenantTx, partyId: string | undefined): SQL;
  /** Unallocated advances per party: `party_id uuid, party_code text, party_name text, amount numeric`. */
  onAccount(t: TenantTx, partyId: string | undefined): SQL;
}

// ---------------------------------------------------------------------------------------------
// Supplier (payable)

const supplierFilter = (column: SQL | typeof suppliers.id, partyId: string | undefined) =>
  partyId === undefined ? sql`true` : sql`${column} = ${partyId}`;

/** What posted payments settled of each supplier's opening balance. */
function openingSettledBySupplier(t: TenantTx): SQL {
  return sql`
    select ${payments.supplierId} as supplier_id, sum(${paymentAllocations.amount}) as amount
    from ${paymentAllocations}
    join ${payments}
      on ${payments.id} = ${paymentAllocations.paymentId}
     and ${payments.companyId} = ${paymentAllocations.companyId}
    where ${paymentAllocations.companyId} = ${t.companyId}
      and ${paymentAllocations.targetType} = 'OPENING'
      and ${payments.status} = 'POSTED'
    group by ${payments.supplierId}`;
}

const supplierSource: PartySource = {
  nature: 'PAYABLE',
  label: 'Supplier',

  async findParty(t, id) {
    const [row] = await t.tx
      .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
      .from(suppliers)
      .where(and(eq(suppliers.companyId, t.companyId), eq(suppliers.id, id)));
    return row ?? null;
  },

  ledgerEntries(t, partyId) {
    return sql`
      select ${suppliers.openingBalanceDate} as entry_date, 'OPENING' as entry_type, 0 as kind_order,
             null::uuid as document_id, null::text as number, null::text as reference,
             0::numeric as debit, ${suppliers.openingBalance} as credit, 0::numeric as tds,
             ${suppliers.id} as row_key
      from ${suppliers}
      where ${suppliers.companyId} = ${t.companyId} and ${suppliers.id} = ${partyId}
        and ${suppliers.openingBalance} > 0
      union all
      select ${purchaseBills.documentDate}, 'PURCHASE_BILL', 1,
             ${purchaseBills.id}, ${purchaseBills.number}, ${purchaseBills.supplierBillNo},
             0::numeric, ${purchaseBills.grandTotal}, 0::numeric, ${purchaseBills.id}
      from ${purchaseBills}
      where ${purchaseBills.companyId} = ${t.companyId}
        and ${purchaseBills.supplierId} = ${partyId}
        and ${purchaseBills.status} = 'POSTED'
      union all
      select ${payments.documentDate}, 'PAYMENT', 2,
             ${payments.id}, ${payments.number}, ${payments.referenceNo},
             ${payments.amount} + ${payments.tdsAmount}, 0::numeric, ${payments.tdsAmount},
             ${payments.id}
      from ${payments}
      where ${payments.companyId} = ${t.companyId}
        and ${payments.supplierId} = ${partyId}
        and ${payments.status} = 'POSTED'`;
  },

  openItems(t, partyId) {
    return sql`
      select ${suppliers.id} as party_id, ${suppliers.code} as party_code,
             ${suppliers.name} as party_name, 'PURCHASE_BILL' as entry_type,
             ${purchaseBills.id} as document_id, ${purchaseBills.number} as number,
             ${purchaseBills.supplierBillNo} as reference,
             ${purchaseBills.documentDate} as document_date,
             coalesce(${purchaseBills.dueDate}, ${purchaseBills.documentDate}) as due_date,
             ${purchaseBills.grandTotal} as total, ${purchaseBills.paidAmount} as paid,
             ${purchaseBills.id} as row_key
      from ${purchaseBills}
      join ${suppliers}
        on ${suppliers.id} = ${purchaseBills.supplierId}
       and ${suppliers.companyId} = ${purchaseBills.companyId}
      where ${purchaseBills.companyId} = ${t.companyId}
        and ${purchaseBills.status} = 'POSTED'
        and ${purchaseBills.paidAmount} < ${purchaseBills.grandTotal}
        and ${supplierFilter(sql`${purchaseBills.supplierId}`, partyId)}
      union all
      select ${suppliers.id}, ${suppliers.code}, ${suppliers.name}, 'OPENING',
             null::uuid, null::text, null::text,
             ${suppliers.openingBalanceDate}, ${suppliers.openingBalanceDate},
             ${suppliers.openingBalance}, coalesce(settled.amount, 0), ${suppliers.id}
      from ${suppliers}
      left join (${openingSettledBySupplier(t)}) settled on settled.supplier_id = ${suppliers.id}
      where ${suppliers.companyId} = ${t.companyId}
        and ${suppliers.openingBalance} > coalesce(settled.amount, 0)
        and ${supplierFilter(suppliers.id, partyId)}`;
  },

  onAccount(t, partyId) {
    return sql`
      select ${suppliers.id} as party_id, ${suppliers.code} as party_code,
             ${suppliers.name} as party_name, sum(${payments.onAccountAmount}) as amount
      from ${payments}
      join ${suppliers}
        on ${suppliers.id} = ${payments.supplierId}
       and ${suppliers.companyId} = ${payments.companyId}
      where ${payments.companyId} = ${t.companyId}
        and ${payments.status} = 'POSTED'
        and ${payments.onAccountAmount} > 0
        and ${supplierFilter(sql`${payments.supplierId}`, partyId)}
      group by ${suppliers.id}, ${suppliers.code}, ${suppliers.name}`;
  },
};

const SOURCES: Readonly<Record<ReportPartyType, PartySource>> = {
  SUPPLIER: supplierSource,
};

export function partySource(type: ReportPartyType): PartySource {
  return SOURCES[type];
}
