/**
 * Splits a long list into batches, so a 5,000-row import becomes a few multi-row INSERTs (far
 * below PostgreSQL's 65,535 bind-parameter limit) instead of 5,000 round trips.
 */

/** Rows per multi-row INSERT (≈ 20 columns × 500 = 10,000 parameters). */
export const INSERT_BATCH_ROWS = 500;

export function batches<T>(values: readonly T[], size: number = INSERT_BATCH_ROWS): T[][] {
  if (size < 1) throw new Error('batches: size must be at least 1');
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}
