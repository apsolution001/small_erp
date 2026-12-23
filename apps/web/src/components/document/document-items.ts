/**
 * Item details a document line needs: its unit (shown next to the quantity, decimals for the
 * keypad) and, for priced lines, the GST rate and the purchase or sale price to prefill.
 *
 * Where they come from, in order:
 * 1. `knownItems`: items the screen already has (the saved document's lines, a PO's pending lines),
 *    as `documentItemRefSchema` (id, code, name, uomCode, uomDecimals).
 * 2. The item master, `GET /masters/items/:id`, sharing the Items screen's cache. That route needs
 *    `masters.item.view`; without it nothing is requested, so the unit is not shown and nothing is
 *    prefilled (the user picks the GST rate; the server still validates everything).
 */
import { itemSchema, type documentItemRefSchema, type Item } from '@erp/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { api } from '@/core/api/client';
import { usePermission } from '@/core/permissions/use-permission';
import { itemApi } from '@/modules/masters/item/item.api';

export type DocumentItemRef = z.infer<typeof documentItemRefSchema>;

/** API path of the item master (`itemApi` uses the same path and cache keys). */
const ITEMS_PATH = '/masters/items';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function itemQuery(id: string) {
  return {
    queryKey: itemApi.keys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`${ITEMS_PATH}/${id}`, itemSchema, { signal }),
  };
}

/** The line form's view of an item master record. */
export function toDocumentItemRef(item: Item): DocumentItemRef {
  return {
    id: item.id,
    code: item.code,
    name: item.name,
    uomCode: item.uom.code,
    uomDecimals: item.uom.decimals,
  };
}

/** True when the user may read item records (the prefill and unit lookups). */
export function useCanReadItems(): boolean {
  return usePermission('masters.item.view');
}

/**
 * The item of a line: from `knownItems` when there, else the item master (when allowed). `null`
 * while none is chosen, loading, or not readable.
 */
export function useDocumentItem(
  itemId: string,
  knownItems: readonly DocumentItemRef[] | undefined,
): DocumentItemRef | null {
  const known = knownItems?.find((item) => item.id === itemId) ?? null;
  const canRead = useCanReadItems();
  const record = useQuery({
    ...itemQuery(itemId),
    enabled: known === null && canRead && UUID.test(itemId),
  });
  if (known !== null) return known;
  return record.data === undefined ? null : toDocumentItemRef(record.data);
}

/**
 * The item master record of a line, also when the screen already knows the item from its saved
 * document (`knownItems` carry no master data like the minimum order quantity). `undefined` while
 * not `enabled`, none is chosen, loading, or not readable.
 */
export function useDocumentItemRecord(itemId: string, enabled: boolean): Item | undefined {
  const canRead = useCanReadItems();
  const allowed = enabled && canRead && UUID.test(itemId);
  const record = useQuery({ ...itemQuery(itemId), enabled: allowed });
  return allowed ? record.data : undefined;
}

/** Reads an item for the prefill (cached like the Items screen). Rejects with the API error. */
export function fetchDocumentItem(queryClient: QueryClient, id: string): Promise<Item> {
  return queryClient.query(itemQuery(id));
}
