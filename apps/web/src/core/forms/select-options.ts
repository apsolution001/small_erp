/**
 * Options of `SelectField`, built from the backend's fixed lists in `@erp/shared` (never typed by
 * hand in a screen):
 *
 *   recordOptions(ITEM_TYPES)                    → RM "Raw material", FG "Finished good", …
 *   recordOptions(INDIAN_STATES, { withKey: true }) → "27 — Maharashtra"
 *   listOptions(GST_RATES, (rate) => `${rate}%`) → "0%", "5%", …
 */
export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

/** `{ KEY: 'Label' }` → options in object order. `withKey` shows the key too (state codes). */
export function recordOptions(
  record: Readonly<Record<string, string>>,
  options: { withKey?: boolean } = {},
): SelectOption[] {
  return Object.entries(record).map(([value, label]) => ({
    value,
    label: options.withKey === true ? `${value} — ${label}` : label,
  }));
}

/** `[0, 5, 12]` → options; `label` formats each value. */
export function listOptions<T extends string | number>(
  values: readonly T[],
  label: (value: T) => string = String,
): SelectOption[] {
  return values.map((value) => ({ value: String(value), label: label(value) }));
}

/** Whether a label has every word of the search text, in any order and letter case. */
export function matchesSearch(label: string, search: string): boolean {
  const text = label.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
