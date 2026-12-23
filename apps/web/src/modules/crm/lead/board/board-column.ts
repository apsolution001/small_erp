/**
 * What one board column shows from its loaded pages: the cards (duplicates removed: a card can
 * shift from page 1 to page 2 between two loads), the stage's total, and the sum of the expected
 * values of the loaded cards. Pure, unit-testable.
 */
import type { Lead } from '@erp/shared';

interface ColumnPage {
  readonly items: readonly Lead[];
  readonly total: number;
}

export interface BoardColumnSummary {
  readonly cards: readonly Lead[];
  /** Leads in this stage (with the assignee filter), from the latest answer. */
  readonly total: number;
  /** Sum of the expected values of `cards`. */
  readonly loadedValue: string;
  /** True when every card of the stage is loaded, so `loadedValue` is the stage's whole value. */
  readonly complete: boolean;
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

export function summarizeBoardColumn(pages: readonly ColumnPage[]): BoardColumnSummary {
  const seen = new Set<string>();
  const cards: Lead[] = [];
  for (const page of pages) {
    for (const card of page.items) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      cards.push(card);
    }
  }
  const total = pages.at(-1)?.total ?? 0;
  return {
    cards,
    total,
    loadedValue: sumAmounts(cards.map((card) => card.expectedValue)),
    complete: cards.length >= total,
  };
}
