/**
 * Contact persons typed inside their owner's form (customer, supplier, lead; contract
 * `crm/contact-persons.ts`, owner decision 2026-12-20 "double entry removed"): form values ⇄ the
 * saved people and the request lines, and which server error paths belong to the editor. Pure,
 * unit-tested. Values are what the user typed; the backend trims and validates.
 *
 * A form sends the FULL list: a line with an `id` updates that person, a line without one adds a
 * person, and a saved person left out of the list is deactivated by the server.
 */
import type { ContactPerson, ContactPersonLineInput, LeadInput } from '@erp/shared';

/** The array field of every owner form (`contactPersons[2].name`). */
export const CONTACT_PERSONS_FIELD = 'contactPersons';

export interface ContactPersonValues {
  /** The saved person this line edits; `null` → a new person. */
  id: string | null;
  name: string;
  designation: string;
  mobile: string;
  email: string;
  /** Customer / supplier only: the main person. Always `false` (and never sent) on a lead. */
  isPrimary: boolean;
}

/** One line of a lead's "Other contact persons" as the API takes it (no primary). */
export type LeadContactPersonLineInput = NonNullable<LeadInput['contactPersons']>[number];

/** A new, empty line ("Add contact person"). */
export function emptyContactPerson(): ContactPersonValues {
  return { id: null, name: '', designation: '', mobile: '', email: '', isPrimary: false };
}

/** A saved person as an editable line; its id is kept, so saving updates the same person. */
export function toContactPersonValues(person: ContactPerson): ContactPersonValues {
  return {
    id: person.id,
    name: person.name,
    designation: person.designation ?? '',
    mobile: person.mobile ?? '',
    email: person.email ?? '',
    isPrimary: person.isPrimary,
  };
}

/** The `contactPersons` of a customer or supplier body. */
export function toPartyContactPersonsRequest(
  lines: readonly ContactPersonValues[],
): ContactPersonLineInput[] {
  return lines.map((line) => ({ ...line }));
}

/** The `contactPersons` of a lead body: the same lines without `isPrimary`. */
export function toLeadContactPersonsRequest(
  lines: readonly ContactPersonValues[],
): LeadContactPersonLineInput[] {
  return lines.map(({ id, name, designation, mobile, email }) => ({
    id,
    name,
    designation,
    mobile,
    email,
  }));
}

const CELLS = ['name', 'designation', 'mobile', 'email'] as const;
const CELL_PATH = /^contactPersons\[\d+\]\.([A-Za-z]+)$/;

/**
 * Whether a server error name (TanStack name, `contactPersons.2.name` → `contactPersons[2].name`)
 * is shown by the editor: the list as a whole (`contactPersons`, e.g. too many people) under the
 * table, or one cell of a line (Primary only `withPrimary`). Anything else, e.g. a line's `id`,
 * goes to the Alert above the form.
 */
export function isContactPersonsErrorField(
  name: string,
  options: { readonly withPrimary: boolean },
): boolean {
  if (name === CONTACT_PERSONS_FIELD) return true;
  const cell = CELL_PATH.exec(name)?.[1];
  if (cell === undefined) return false;
  return (
    (CELLS as readonly string[]).includes(cell) || (options.withPrimary && cell === 'isPrimary')
  );
}
