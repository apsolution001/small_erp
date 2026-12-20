/**
 * Contact persons (owner, 2026-12-20: "double entry removed"). A person is typed ONCE, inside the
 * form of its owner (a customer, a supplier or a lead), and is listed with everyone else on
 * CRM → Contact Persons. Converting a lead moves its people to the new customer.
 *
 * - customer / supplier: any number of people, at most ONE primary (the main person);
 * - lead: the lead's own person is its main person, so its other contact persons have no primary.
 *
 * A form sends the FULL list: a line with an `id` updates that person, a line without one adds a
 * person, and an active person left out of the list is deactivated (never deleted: history stays).
 * Kept apart from `crm.ts` so the party contract (`masters/parties.ts`) can import it without a
 * cycle.
 */
import { z } from 'zod';
import { optionalEmailSchema, optionalMobileSchema, optionalText } from '../masters/common.js';

/** Who a contact person belongs to: a fixed list owned by the backend. */
export const CONTACT_OWNER_TYPES = {
  CUSTOMER: 'Customer',
  SUPPLIER: 'Supplier',
  LEAD: 'Lead',
} as const;
export const contactOwnerTypeSchema = z.enum(['CUSTOMER', 'SUPPLIER', 'LEAD'], {
  error: 'Choose who this person belongs to.',
});
export type ContactOwnerType = z.infer<typeof contactOwnerTypeSchema>;

/** Most people one form may hold (a guard against runaway payloads, not a business limit). */
export const MAX_CONTACT_PERSONS = 50;

const personFields = {
  /** The saved person this line edits; null → a new person. */
  id: z.uuid().nullable().prefault(null),
  name: z.string().trim().min(1, 'Enter the name.').max(100, 'Too long.'),
  designation: optionalText(100),
  mobile: optionalMobileSchema,
  email: optionalEmailSchema,
};

/** One line of a lead's "Other contact persons" (never primary: the lead's person is). */
export const leadContactPersonInputSchema = z.object(personFields);

/** One line of a customer's or supplier's "Contact persons". */
export const partyContactPersonInputSchema = z.object({
  ...personFields,
  isPrimary: z.boolean().prefault(false),
});
export type ContactPersonLineInput = z.input<typeof partyContactPersonInputSchema>;

/** Each `id` at most once in a list. */
function uniqueIds(lines: readonly { id: string | null }[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    if (line.id === null) return;
    if (seen.has(line.id)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'name'],
        message: 'This person is listed twice. Remove one line.',
      });
    }
    seen.add(line.id);
  });
}

const TOO_MANY = `At most ${MAX_CONTACT_PERSONS} contact persons.`;

export const leadContactPersonsInputSchema = z
  .array(leadContactPersonInputSchema)
  .max(MAX_CONTACT_PERSONS, TOO_MANY)
  .superRefine(uniqueIds)
  .prefault([]);

export const partyContactPersonsInputSchema = z
  .array(partyContactPersonInputSchema)
  .max(MAX_CONTACT_PERSONS, TOO_MANY)
  .superRefine((lines, ctx) => {
    uniqueIds(lines, ctx);
    let primaries = 0;
    lines.forEach((line, index) => {
      if (!line.isPrimary) return;
      primaries += 1;
      if (primaries > 1) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'isPrimary'],
          message: 'Only one primary contact person. Turn this one off.',
        });
      }
    });
  })
  .prefault([]);

/** A saved contact person as its owner's form and view page show it (active people only). */
export const contactPersonSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  designation: z.string().nullable(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  isPrimary: z.boolean(),
});
export type ContactPerson = z.infer<typeof contactPersonSchema>;
