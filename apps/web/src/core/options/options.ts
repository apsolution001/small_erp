/**
 * Dropdowns of large masters (estate List & Dropdown rule): searched on the server through the
 * master's `GET …/options?q=&include=` endpoint, at most 50 answers + `truncated`. Only ACTIVE
 * records are offered for a new choice; `include=<savedId>` adds the saved value (maybe inactive)
 * so a form can still show its name.
 *
 * Pure helpers, unit-tested; the component is `OptionsCombobox`.
 */
import { optionsResponseSchema, type Option, type OptionsResponse } from '@erp/shared';
import { api, type ApiClient } from '../api/client';

/** Where a combobox gets its options: a query-key prefix and the fetch. One per master. */
export interface OptionsSource {
  /** Query-key prefix, e.g. `['masters', 'uom', 'options']`. */
  readonly key: readonly unknown[];
  readonly fetch: (query: OptionsQuery, signal: AbortSignal) => Promise<OptionsResponse>;
}

export interface OptionsQuery {
  readonly q?: string;
  readonly include?: string;
}

/** The options source of a master at `basePath` (`/masters/uoms` → `GET /masters/uoms/options`). */
export function createOptionsSource(
  basePath: string,
  key: readonly unknown[],
  client: ApiClient = api,
): OptionsSource {
  return {
    key,
    fetch: (query, signal) =>
      client.get(`${basePath}/options`, optionsResponseSchema, { query: { ...query }, signal }),
  };
}

/** The request for a search text and the saved value (empty parts left out). */
export function optionsQuery(search: string, selectedId: string | null): OptionsQuery {
  const q = search.trim();
  return {
    ...(q === '' ? {} : { q }),
    ...(selectedId === null || selectedId === '' ? {} : { include: selectedId }),
  };
}

/** `KG — Kilogram`, or just the name when the master has no code. */
export function optionLabel(option: Pick<Option, 'code' | 'name'>): string {
  return option.code === null || option.code === ''
    ? option.name
    : `${option.code} — ${option.name}`;
}

/**
 * What the list offers: active records, plus the saved value even when inactive (so it can stay
 * chosen); any other inactive record is never offered. Order kept, duplicates removed.
 */
export function selectableOptions(items: readonly Option[], selectedId: string | null): Option[] {
  const seen = new Set<string>();
  return items.filter((option) => {
    if (seen.has(option.id)) return false;
    seen.add(option.id);
    return option.isActive || option.id === selectedId;
  });
}

/**
 * The option to show for the saved value: from the latest answer, else the one the user picked
 * last (`known`), else `null` (not loaded yet). Never an option of another id.
 */
export function resolveSelectedOption(
  selectedId: string | null,
  items: readonly Option[] | undefined,
  known: Option | null,
): Option | null {
  if (selectedId === null || selectedId === '') return null;
  const fromAnswer = items?.find((option) => option.id === selectedId);
  if (fromAnswer) return fromAnswer;
  return known?.id === selectedId ? known : null;
}

/** Shown under the list when more than the first 50 records match. */
export const TRUNCATED_HINT = 'Type more to narrow the list.';
