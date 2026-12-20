/**
 * Helpers for the server-rendered screen tests that show contact persons (customer, supplier,
 * lead, convert): read one rendered tag of the people table by one of its attributes, whatever
 * order React wrote the attributes in.
 */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The first opening tag that carries `attribute` (e.g. `id="contactPersons[0].name"`), or `''`. */
export function tagWith(html: string, attribute: string): string {
  return new RegExp(`<[a-z]+[^>]*${escapeRegExp(attribute)}[^>]*>`).exec(html)?.[0] ?? '';
}

/** The Primary switch of person `n` (1-based), as rendered. */
export function primarySwitch(html: string, n: number): string {
  return tagWith(html, `aria-label="Primary, person ${String(n)}"`);
}

/** The text input of one cell of person `index` (0-based), as rendered. */
export function personCell(
  html: string,
  index: number,
  cell: 'name' | 'designation' | 'mobile' | 'email',
): string {
  return tagWith(html, `id="contactPersons[${String(index)}].${cell}"`);
}
