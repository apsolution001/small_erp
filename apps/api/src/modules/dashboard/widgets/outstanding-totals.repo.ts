/**
 * Outstanding totals of the dashboard, over the SAME open items and advances as the Outstanding
 * report (`accounts/party-sources.ts`), so the card and the report always agree:
 * - balance  = what is unpaid of every open item (posted bills / invoices and opening balances);
 * - overdue  = the part already past its due date (the report's buckets other than "Not due");
 * - onAccount = unallocated advances (payments to suppliers / receipts from customers).
 * Every fragment filters by `t.companyId`.
 */
import type { ReportPartyType } from '@erp/shared';
import { sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { partySource } from '../../accounts/party-sources.js';

export interface OutstandingTotals {
  balance: string;
  overdue: string;
  openItems: number;
  onAccount: string;
}

interface RawTotals extends Record<string, unknown> {
  balance: string;
  overdue: string;
  open_items: number | string;
  on_account: string;
}

export async function outstandingTotals(
  t: TenantTx,
  partyType: ReportPartyType,
  asOf: string,
): Promise<OutstandingTotals> {
  const source = partySource(partyType);
  const [row] = await t.tx.execute<RawTotals>(sql`
    select coalesce(sum(o.total - o.paid), 0)::numeric(15,2)::text as balance,
           coalesce(sum(o.total - o.paid) filter (where o.due_date < ${asOf}::date), 0)
             ::numeric(15,2)::text as overdue,
           count(*)::int as open_items,
           (select coalesce(sum(a.amount), 0)
              from (${source.onAccount(t, undefined, asOf)}) a)::numeric(15,2)::text as on_account
    from (${source.openItems(t, undefined, asOf)}) o`);
  return {
    balance: row?.balance ?? '0.00',
    overdue: row?.overdue ?? '0.00',
    openItems: Number(row?.open_items ?? 0),
    onAccount: row?.on_account ?? '0.00',
  };
}
