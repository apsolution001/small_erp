/**
 * How an opportunity is shown: stage labels and badge look, the party (lead or customer), and
 * column totals. Pure, unit-tested.
 */
import {
  OPPORTUNITY_STAGES,
  opportunityStageSchema,
  type Opportunity,
  type OpportunityStage,
} from '@erp/shared';
import { format, isValid, parseISO } from 'date-fns';

/** A calendar date (`2026-12-31`) as `31 Dec 2026`; `null` stays `null` (shown as "—"). */
export function formatDate(date: string | null): string | null {
  if (date === null) return null;
  const parsed = parseISO(date);
  return isValid(parsed) ? format(parsed, 'dd MMM yyyy') : date;
}

/** The pipeline in board order (the backend's fixed list). */
export const STAGES: readonly OpportunityStage[] = opportunityStageSchema.options;

/** `NEGOTIATION` → "Negotiation". */
export function stageLabel(stage: OpportunityStage): string {
  return OPPORTUNITY_STAGES[stage];
}

export type StageBadgeVariant = 'outline' | 'secondary' | 'default' | 'destructive';

/** Open stages are quiet; Won stands out; Lost reads as closed-bad. */
export function stageBadgeVariant(stage: OpportunityStage): StageBadgeVariant {
  switch (stage) {
    case 'NEW':
      return 'outline';
    case 'PROPOSAL':
    case 'NEGOTIATION':
      return 'secondary';
    case 'WON':
      return 'default';
    case 'LOST':
      return 'destructive';
  }
}

export type PartyKind = 'lead' | 'customer';

/** Who the opportunity is for: the customer name, or the lead's person; `null` if neither. */
export function partyOf(
  opportunity: Pick<Opportunity, 'lead' | 'customer'>,
): { kind: PartyKind; id: string; name: string } | null {
  if (opportunity.customer !== null) {
    return { kind: 'customer', id: opportunity.customer.id, name: opportunity.customer.name };
  }
  if (opportunity.lead !== null) {
    return { kind: 'lead', id: opportunity.lead.id, name: opportunity.lead.personName };
  }
  return null;
}

/** "Acme Traders (customer)" / "Ravi Kumar (lead)" for lists and cards. */
export function partyLabel(opportunity: Pick<Opportunity, 'lead' | 'customer'>): string | null {
  const party = partyOf(opportunity);
  return party === null ? null : `${party.name} (${party.kind})`;
}

const AMOUNT = /^(\d+)(?:\.(\d+))?$/;

/**
 * Exact sum of amounts sent as text (`"125000.50"`), without floating-point error: each amount
 * is scaled to whole units of its smallest decimal and added as a BigInt. The result has the
 * largest number of decimals seen, at least 2 (`"0.00"` for none). Text that is not an amount is
 * a contract break and throws.
 */
export function sumAmounts(amounts: readonly string[]): string {
  const parsed = amounts.map((amount) => {
    const match = AMOUNT.exec(amount.trim());
    if (match === null) throw new Error(`Not an amount: "${amount}"`);
    return { whole: match[1] ?? '0', fraction: match[2] ?? '' };
  });
  const decimals = Math.max(2, ...parsed.map((amount) => amount.fraction.length));
  let total = 0n;
  for (const { whole, fraction } of parsed) {
    total += BigInt(whole + fraction.padEnd(decimals, '0'));
  }
  const digits = total.toString().padStart(decimals + 1, '0');
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}
