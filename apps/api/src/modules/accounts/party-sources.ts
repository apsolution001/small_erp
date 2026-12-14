/**
 * Where a party's accounts come from, per party type (owner, 2026-12-11: ledger and outstanding are
 * QUERIES over posted documents, no stored ledger). The Party Ledger and Outstanding reports are
 * written against `PartySource`; each party type supplies the SQL of its own documents:
 *
 *   SUPPLIER   opening balance + posted purchase bills (credits) − posted payments incl. TDS
 *              (debits); balances are PAYABLE (credit − debit)
 *   CUSTOMER   opening balance + posted sales invoices (debits) − posted receipts incl. TDS
 *              (credits); balances are RECEIVABLE (debit − credit)
 *
 * Every fragment filters by `t.companyId` (RLS is the second net) and joins only same-company rows.
 * Column contract of each fragment is documented on its function; dates are `date`, money `numeric`.
 */
import type { ReportPartyType } from '@erp/shared';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import {
  customers,
  paymentAllocations,
  payments,
  purchaseBills,
  receiptAllocations,
  receipts,
  salesInvoices,
  suppliers,
} from '../../db/schema/index.js';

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
   * Open items (balance > 0) of one or every party AS OF a date: `party_id uuid, party_code text,
   * party_name text, entry_type text, document_id uuid, number text, reference text,
   * document_date date, due_date date, total numeric, paid numeric, row_key uuid`.
   *
   * Only documents (and the opening balance) dated on or before `asOf`; `paid` counts only the
   * allocations of payments / receipts that are POSTED and dated on or before `asOf` (cancelled
   * ones never count), so a report as of a past date shows what was open then.
   */
  openItems(t: TenantTx, partyId: string | undefined, asOf: string): SQL;
  /**
   * Unallocated advances per party from posted payments / receipts dated on or before `asOf`:
   * `party_id uuid, party_code text, party_name text, amount numeric`.
   */
  onAccount(t: TenantTx, partyId: string | undefined, asOf: string): SQL;
}

// ---------------------------------------------------------------------------------------------
// Supplier (payable)

const partyFilter = (
  column: SQL | typeof suppliers.id | typeof customers.id,
  partyId: string | undefined,
) => (partyId === undefined ? sql`true` : sql`${column} = ${partyId}`);

/** What posted payments dated on or before `asOf` settled of each supplier's opening balance. */
function openingSettledBySupplier(t: TenantTx, asOf: string): SQL {
  return sql`
    select ${payments.supplierId} as supplier_id, sum(${paymentAllocations.amount}) as amount
    from ${paymentAllocations}
    join ${payments}
      on ${payments.id} = ${paymentAllocations.paymentId}
     and ${payments.companyId} = ${paymentAllocations.companyId}
    where ${paymentAllocations.companyId} = ${t.companyId}
      and ${paymentAllocations.targetType} = 'OPENING'
      and ${payments.status} = 'POSTED'
      and ${payments.documentDate} <= ${asOf}::date
    group by ${payments.supplierId}`;
}

/** What posted payments dated on or before `asOf` settled of each bill. */
function paidByBill(t: TenantTx, asOf: string): SQL {
  return sql`
    select ${paymentAllocations.purchaseBillId} as bill_id, sum(${paymentAllocations.amount}) as amount
    from ${paymentAllocations}
    join ${payments}
      on ${payments.id} = ${paymentAllocations.paymentId}
     and ${payments.companyId} = ${paymentAllocations.companyId}
    where ${paymentAllocations.companyId} = ${t.companyId}
      and ${paymentAllocations.targetType} = 'BILL'
      and ${payments.status} = 'POSTED'
      and ${payments.documentDate} <= ${asOf}::date
    group by ${paymentAllocations.purchaseBillId}`;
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

  openItems(t, partyId, asOf) {
    return sql`
      select ${suppliers.id} as party_id, ${suppliers.code} as party_code,
             ${suppliers.name} as party_name, 'PURCHASE_BILL' as entry_type,
             ${purchaseBills.id} as document_id, ${purchaseBills.number} as number,
             ${purchaseBills.supplierBillNo} as reference,
             ${purchaseBills.documentDate} as document_date,
             coalesce(${purchaseBills.dueDate}, ${purchaseBills.documentDate}) as due_date,
             ${purchaseBills.grandTotal} as total, coalesce(paid.amount, 0) as paid,
             ${purchaseBills.id} as row_key
      from ${purchaseBills}
      join ${suppliers}
        on ${suppliers.id} = ${purchaseBills.supplierId}
       and ${suppliers.companyId} = ${purchaseBills.companyId}
      left join (${paidByBill(t, asOf)}) paid on paid.bill_id = ${purchaseBills.id}
      where ${purchaseBills.companyId} = ${t.companyId}
        and ${purchaseBills.status} = 'POSTED'
        and ${purchaseBills.documentDate} <= ${asOf}::date
        and coalesce(paid.amount, 0) < ${purchaseBills.grandTotal}
        and ${partyFilter(sql`${purchaseBills.supplierId}`, partyId)}
      union all
      select ${suppliers.id}, ${suppliers.code}, ${suppliers.name}, 'OPENING',
             null::uuid, null::text, null::text,
             ${suppliers.openingBalanceDate}, ${suppliers.openingBalanceDate},
             ${suppliers.openingBalance}, coalesce(settled.amount, 0), ${suppliers.id}
      from ${suppliers}
      left join (${openingSettledBySupplier(t, asOf)}) settled
        on settled.supplier_id = ${suppliers.id}
      where ${suppliers.companyId} = ${t.companyId}
        and ${suppliers.openingBalanceDate} <= ${asOf}::date
        and ${suppliers.openingBalance} > coalesce(settled.amount, 0)
        and ${partyFilter(suppliers.id, partyId)}`;
  },

  onAccount(t, partyId, asOf) {
    return sql`
      select ${suppliers.id} as party_id, ${suppliers.code} as party_code,
             ${suppliers.name} as party_name, sum(${payments.onAccountAmount}) as amount
      from ${payments}
      join ${suppliers}
        on ${suppliers.id} = ${payments.supplierId}
       and ${suppliers.companyId} = ${payments.companyId}
      where ${payments.companyId} = ${t.companyId}
        and ${payments.status} = 'POSTED'
        and ${payments.documentDate} <= ${asOf}::date
        and ${payments.onAccountAmount} > 0
        and ${partyFilter(sql`${payments.supplierId}`, partyId)}
      group by ${suppliers.id}, ${suppliers.code}, ${suppliers.name}`;
  },
};

// ---------------------------------------------------------------------------------------------
// Customer (receivable)

/** What posted receipts dated on or before `asOf` settled of each customer's opening balance. */
function openingSettledByCustomer(t: TenantTx, asOf: string): SQL {
  return sql`
    select ${receipts.customerId} as customer_id, sum(${receiptAllocations.amount}) as amount
    from ${receiptAllocations}
    join ${receipts}
      on ${receipts.id} = ${receiptAllocations.receiptId}
     and ${receipts.companyId} = ${receiptAllocations.companyId}
    where ${receiptAllocations.companyId} = ${t.companyId}
      and ${receiptAllocations.targetType} = 'OPENING'
      and ${receipts.status} = 'POSTED'
      and ${receipts.documentDate} <= ${asOf}::date
    group by ${receipts.customerId}`;
}

/** What posted receipts dated on or before `asOf` settled of each invoice. */
function paidByInvoice(t: TenantTx, asOf: string): SQL {
  return sql`
    select ${receiptAllocations.salesInvoiceId} as invoice_id,
           sum(${receiptAllocations.amount}) as amount
    from ${receiptAllocations}
    join ${receipts}
      on ${receipts.id} = ${receiptAllocations.receiptId}
     and ${receipts.companyId} = ${receiptAllocations.companyId}
    where ${receiptAllocations.companyId} = ${t.companyId}
      and ${receiptAllocations.targetType} = 'INVOICE'
      and ${receipts.status} = 'POSTED'
      and ${receipts.documentDate} <= ${asOf}::date
    group by ${receiptAllocations.salesInvoiceId}`;
}

const customerSource: PartySource = {
  nature: 'RECEIVABLE',
  label: 'Customer',

  async findParty(t, id) {
    const [row] = await t.tx
      .select({ id: customers.id, code: customers.code, name: customers.name })
      .from(customers)
      .where(and(eq(customers.companyId, t.companyId), eq(customers.id, id)));
    return row ?? null;
  },

  ledgerEntries(t, partyId) {
    return sql`
      select ${customers.openingBalanceDate} as entry_date, 'OPENING' as entry_type, 0 as kind_order,
             null::uuid as document_id, null::text as number, null::text as reference,
             ${customers.openingBalance} as debit, 0::numeric as credit, 0::numeric as tds,
             ${customers.id} as row_key
      from ${customers}
      where ${customers.companyId} = ${t.companyId} and ${customers.id} = ${partyId}
        and ${customers.openingBalance} > 0
      union all
      select ${salesInvoices.documentDate}, 'SALES_INVOICE', 1,
             ${salesInvoices.id}, ${salesInvoices.number}, null::text,
             ${salesInvoices.grandTotal}, 0::numeric, 0::numeric, ${salesInvoices.id}
      from ${salesInvoices}
      where ${salesInvoices.companyId} = ${t.companyId}
        and ${salesInvoices.customerId} = ${partyId}
        and ${salesInvoices.status} = 'POSTED'
      union all
      select ${receipts.documentDate}, 'RECEIPT', 2,
             ${receipts.id}, ${receipts.number}, ${receipts.referenceNo},
             0::numeric, ${receipts.amount} + ${receipts.tdsAmount}, ${receipts.tdsAmount},
             ${receipts.id}
      from ${receipts}
      where ${receipts.companyId} = ${t.companyId}
        and ${receipts.customerId} = ${partyId}
        and ${receipts.status} = 'POSTED'`;
  },

  openItems(t, partyId, asOf) {
    return sql`
      select ${customers.id} as party_id, ${customers.code} as party_code,
             ${customers.name} as party_name, 'SALES_INVOICE' as entry_type,
             ${salesInvoices.id} as document_id, ${salesInvoices.number} as number,
             null::text as reference,
             ${salesInvoices.documentDate} as document_date,
             coalesce(${salesInvoices.dueDate}, ${salesInvoices.documentDate}) as due_date,
             ${salesInvoices.grandTotal} as total, coalesce(paid.amount, 0) as paid,
             ${salesInvoices.id} as row_key
      from ${salesInvoices}
      join ${customers}
        on ${customers.id} = ${salesInvoices.customerId}
       and ${customers.companyId} = ${salesInvoices.companyId}
      left join (${paidByInvoice(t, asOf)}) paid on paid.invoice_id = ${salesInvoices.id}
      where ${salesInvoices.companyId} = ${t.companyId}
        and ${salesInvoices.status} = 'POSTED'
        and ${salesInvoices.documentDate} <= ${asOf}::date
        and coalesce(paid.amount, 0) < ${salesInvoices.grandTotal}
        and ${partyFilter(sql`${salesInvoices.customerId}`, partyId)}
      union all
      select ${customers.id}, ${customers.code}, ${customers.name}, 'OPENING',
             null::uuid, null::text, null::text,
             ${customers.openingBalanceDate}, ${customers.openingBalanceDate},
             ${customers.openingBalance}, coalesce(settled.amount, 0), ${customers.id}
      from ${customers}
      left join (${openingSettledByCustomer(t, asOf)}) settled
        on settled.customer_id = ${customers.id}
      where ${customers.companyId} = ${t.companyId}
        and ${customers.openingBalanceDate} <= ${asOf}::date
        and ${customers.openingBalance} > coalesce(settled.amount, 0)
        and ${partyFilter(customers.id, partyId)}`;
  },

  onAccount(t, partyId, asOf) {
    return sql`
      select ${customers.id} as party_id, ${customers.code} as party_code,
             ${customers.name} as party_name, sum(${receipts.onAccountAmount}) as amount
      from ${receipts}
      join ${customers}
        on ${customers.id} = ${receipts.customerId}
       and ${customers.companyId} = ${receipts.companyId}
      where ${receipts.companyId} = ${t.companyId}
        and ${receipts.status} = 'POSTED'
        and ${receipts.documentDate} <= ${asOf}::date
        and ${receipts.onAccountAmount} > 0
        and ${partyFilter(sql`${receipts.customerId}`, partyId)}
      group by ${customers.id}, ${customers.code}, ${customers.name}`;
  },
};

const SOURCES: Readonly<Record<ReportPartyType, PartySource>> = {
  SUPPLIER: supplierSource,
  CUSTOMER: customerSource,
};

export function partySource(type: ReportPartyType): PartySource {
  return SOURCES[type];
}
