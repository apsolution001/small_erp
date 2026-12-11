/**
 * The payment form's money logic (pure, unit-tested; amounts in integer paise, never floats):
 *
 * - TDS of a line: the supplier's TDS % on the TAXABLE part of what the line settles
 *   (`taxable × settled / total`), rounded half-up to the paisa. The opening balance has no
 *   known taxable value, so no TDS. The form's TDS is the sum of its lines' TDS (a prefill: the
 *   user may change it; the server only checks the totals).
 * - "Fill oldest first": spreads the NET amount paid over the open items in the order shown
 *   (oldest due first). A line settles its whole balance when the net amount left covers its
 *   balance minus its TDS; otherwise it settles the largest part whose net (part − its TDS) still
 *   fits, and the rest stays on account. The result says how much TDS that deducts.
 */
import { percentOfPaise, toPaise, tryPaise } from '@erp/shared';

/** An open item as the form sees it (`key` = `OPENING` or the bill id). */
export interface AllocationRowInfo {
  readonly key: string;
  readonly total: string;
  readonly taxable: string;
  readonly balance: string;
}

/** TDS on settling `settled` paise of a row (0 without a TDS % or a taxable value). */
export function tdsOfPaise(row: AllocationRowInfo, settled: bigint, tdsPct: string): bigint {
  const total = toPaise(row.total);
  const taxable = toPaise(row.taxable);
  if (settled <= 0n || total <= 0n || taxable <= 0n || toPaise(tdsPct) <= 0n) return 0n;
  // Taxable part of the settled amount, rounded half-up.
  const base = (settled * taxable * 2n + total) / (total * 2n);
  return percentOfPaise(base, tdsPct);
}

/** Suggested TDS for the typed amounts (blank or malformed amounts count as 0). */
export function suggestedTdsPaise(
  rows: readonly AllocationRowInfo[],
  amounts: Readonly<Record<string, string>>,
  tdsPct: string,
): bigint {
  let tds = 0n;
  for (const row of rows) {
    const settled = tryPaise(amounts[row.key] ?? '');
    if (settled !== null && settled > 0n) tds += tdsOfPaise(row, settled, tdsPct);
  }
  return tds;
}

export interface FillResult {
  /** Amount per row key, in paise (rows not reached are absent). */
  readonly amounts: ReadonlyMap<string, bigint>;
  readonly tds: bigint;
}

/** Largest part of `row` whose net (part − TDS) is at most `net` (TDS grows slower than parts). */
function largestPartWithin(row: AllocationRowInfo, net: bigint, tdsPct: string): bigint {
  let low = 0n;
  let high = toPaise(row.balance);
  while (low < high) {
    const middle = (low + high + 1n) / 2n;
    if (middle - tdsOfPaise(row, middle, tdsPct) <= net) low = middle;
    else high = middle - 1n;
  }
  return low;
}

/** Spreads the net amount over the rows in order (see the file comment). */
export function fillOldestFirst(
  rows: readonly AllocationRowInfo[],
  netPaise: bigint,
  tdsPct: string,
): FillResult {
  const amounts = new Map<string, bigint>();
  let left = netPaise;
  let tds = 0n;
  for (const row of rows) {
    if (left <= 0n) break;
    const balance = toPaise(row.balance);
    if (balance <= 0n) continue;
    const fullTds = tdsOfPaise(row, balance, tdsPct);
    const part = balance - fullTds <= left ? balance : largestPartWithin(row, left, tdsPct);
    if (part <= 0n) break;
    const partTds = tdsOfPaise(row, part, tdsPct);
    amounts.set(row.key, part);
    tds += partTds;
    left -= part - partTds;
    if (part < balance) break;
  }
  return { amounts, tds };
}
