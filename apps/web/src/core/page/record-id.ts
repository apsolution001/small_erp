import { useParams } from 'react-router';
import { z } from 'zod';

const idSchema = z.uuid();

/** The record id of a URL segment when it is a valid id, else `null` (shown as "not found"). */
export function parseRecordId(value: string | undefined): string | null {
  const parsed = idSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `:id` of the current route (View / Edit pages), validated: `null` when malformed or missing. */
export function useRecordId(): string | null {
  return parseRecordId(useParams().id);
}
