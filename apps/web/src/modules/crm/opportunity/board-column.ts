/**
 * What one board column shows from its loaded pages: the cards (duplicates removed: a card can
 * shift from page 1 to page 2 between two loads), the stage's total, and the sum of the expected
 * values of the loaded cards. Pure, unit-tested.
 */
import type { Opportunity } from '@erp/shared';
import { sumAmounts } from './opportunity-display';

interface ColumnPage {
  readonly items: readonly Opportunity[];
  readonly total: number;
}

export interface BoardColumnSummary {
  readonly cards: readonly Opportunity[];
  /** Opportunities in this stage (with the owner filter), from the latest answer. */
  readonly total: number;
  /** Sum of the expected values of `cards`. */
  readonly loadedValue: string;
  /** True when every card of the stage is loaded, so `loadedValue` is the stage's whole value. */
  readonly complete: boolean;
}

export function summarizeBoardColumn(pages: readonly ColumnPage[]): BoardColumnSummary {
  const seen = new Set<string>();
  const cards: Opportunity[] = [];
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
