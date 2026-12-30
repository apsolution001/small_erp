/** India days (Asia/Kolkata) as SQL bounds of a timestamptz column: `>= start` and `< end`. */
import { sql, type SQL } from 'drizzle-orm';

/**
 * Written into the SQL as a constant (it is never user input), so `AT TIME ZONE` gets a plain text
 * literal.
 */
const INDIA_TIME_ZONE = sql.raw("'Asia/Kolkata'");

/** Midnight (India) at the start of `day` (`YYYY-MM-DD`), as a timestamptz expression. */
export function indiaDayStart(day: string): SQL {
  return sql`((${day}::date)::timestamp at time zone ${INDIA_TIME_ZONE})`;
}

/** Midnight (India) at the end of `day`: the exclusive upper bound of that day. */
export function indiaDayEnd(day: string): SQL {
  return sql`((${day}::date + 1)::timestamp at time zone ${INDIA_TIME_ZONE})`;
}
