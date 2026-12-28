/**
 * Defaults a new document's form needs before it opens:
 *
 * - `useSingleWarehouse`: when the company has exactly one active warehouse, screens pick it
 *   automatically (shared contract, `warehouseInputSchema`). Read from the warehouse dropdown
 *   (`GET /masters/warehouses/options`, open to every signed-in user, active only), sharing the
 *   combobox's cache entry.
 * - `useCompanyStateCode`: the company's state, which with the party's state decides the tax mode
 *   of the amount PREVIEW (CGST + SGST or IGST, `taxModeFor`). It is read from the company
 *   settings, which need `masters.company.view`; without it the preview shows one "GST" figure.
 *
 * And while it is open, the chosen item's default warehouse: `useDefaultWarehousePrefill` (one
 * warehouse per document) and `useLineWarehousePrefill` (one per line). Where stock is taken OUT, it
 * is filled in only when that warehouse has stock of the item.
 */
import { companySettingsSchema, type Item } from '@erp/shared';
import type { AnyFormApi } from '@tanstack/react-form';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { setFieldFromCode } from '@/core/forms/field-errors';
import { optionsQuery } from '@/core/options/options';
import { usePermission } from '@/core/permissions/use-permission';
import { inStockItemOptions } from '@/modules/masters/item/item.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { companySettingsKeys } from '@/modules/settings/company/company.api';
import { fetchDocumentItem, useCanReadItems } from './document-items';

export interface SingleWarehouse {
  /** True until the answer is known (a create page waits, so the field opens filled). */
  readonly isPending: boolean;
  /** The only active warehouse, or `null` (none, several, or the list could not be read). */
  readonly warehouseId: string | null;
}

export function useSingleWarehouse(enabled = true): SingleWarehouse {
  const query = optionsQuery('', null);
  const options = useQuery({
    queryKey: [...warehouseApi.options.key, query],
    queryFn: ({ signal }) => warehouseApi.options.fetch(query, signal),
    enabled,
  });
  if (!enabled) return { isPending: false, warehouseId: null };
  if (options.isPending) return { isPending: true, warehouseId: null };
  const active = options.data?.items.filter((option) => option.isActive) ?? [];
  const only = options.data?.truncated === false && active.length === 1 ? active[0] : undefined;
  return { isPending: false, warehouseId: only?.id ?? null };
}

/**
 * The company's state code: `undefined` while not known on this screen (not allowed, loading or
 * failed), `null` when the company has no state set (the API then treats every party as another
 * state: IGST), else the code.
 */
export function useCompanyStateCode(): string | null | undefined {
  const allowed = usePermission('masters.company.view');
  // Same request and cache entry as the Company settings screen (`useCompanySettings`).
  const settings = useQuery({
    queryKey: companySettingsKeys.detail,
    queryFn: ({ signal }) => api.get('/settings/company', companySettingsSchema, { signal }),
    enabled: allowed,
  });
  return allowed ? settings.data?.stateCode : undefined;
}

/** The parts of a stock document's form the warehouse prefill uses. */
export type WarehousePrefillForm = Pick<
  AnyFormApi,
  'getFieldValue' | 'setFieldValue' | 'getFieldMeta' | 'setFieldMeta'
>;

/**
 * Whether the warehouse has stock of the item. Asks the in-stock item dropdown for the item's code:
 * an exact code is always among its first answers, so the 50-answer limit can't hide it. Never sent
 * with `include`, which returns the item without stock too. The answer sits under the inventory key,
 * so every stock change refreshes it. Rejects with the API error.
 */
async function hasStockIn(
  queryClient: QueryClient,
  item: Pick<Item, 'id' | 'code'>,
  warehouseId: string,
): Promise<boolean> {
  const source = inStockItemOptions(warehouseId);
  const query = optionsQuery(item.code, null);
  const options = await queryClient.query({
    queryKey: [...source.key, query],
    queryFn: ({ signal }) => source.fetch(query, signal),
  });
  return options.items.some((option) => option.id === item.id);
}

/**
 * The item's default warehouse when it is still active and, if `takesStockOut()`, has stock of the
 * item; else `null`. `takesStockOut` is read after the first answers arrived, so it sees what the
 * user chose meanwhile. Rejects with the API error.
 */
async function usableDefaultWarehouse(
  queryClient: QueryClient,
  itemId: string,
  takesStockOut: () => boolean,
): Promise<string | null> {
  const item = await fetchDocumentItem(queryClient, itemId);
  const { defaultWarehouse } = item;
  if (defaultWarehouse === null) return null;
  // The dropdown's own request for this value (same cache entry): it tells whether it is active.
  const query = optionsQuery('', defaultWarehouse.id);
  const options = await queryClient.query({
    queryKey: [...warehouseApi.options.key, query],
    queryFn: ({ signal }) => warehouseApi.options.fetch(query, signal),
  });
  const option = options.items.find((entry) => entry.id === defaultWarehouse.id);
  if (option?.isActive !== true) return null;
  if (takesStockOut() && !(await hasStockIn(queryClient, item, option.id))) return null;
  return option.id;
}

/**
 * For `DocumentLinesEditor`'s `onItemChosen` on a new stock document with one `warehouseId`: when an
 * item is chosen while the warehouse is still empty, fills in the item's default warehouse. A chosen
 * warehouse is never replaced. Only a prefill: without `masters.item.view`, or when a read fails,
 * the user picks the warehouse. `enabled` is false when editing a saved draft.
 *
 * `takesStockOut` tells whether the document takes this item out of stock: then a default warehouse
 * without stock of it is not filled in. Left out: a document that brings stock in.
 */
export function useDefaultWarehousePrefill(
  form: WarehousePrefillForm,
  enabled: boolean,
  takesStockOut: (itemId: string) => boolean = () => false,
): (itemId: string) => void {
  const queryClient = useQueryClient();
  const canReadItems = useCanReadItems();

  const prefill = async (itemId: string) => {
    const isEmpty = () => form.getFieldValue('warehouseId') === '';
    if (!enabled || !canReadItems || !isEmpty()) return;
    let warehouseId: string | null;
    try {
      warehouseId = await usableDefaultWarehouse(queryClient, itemId, () => takesStockOut(itemId));
    } catch {
      return;
    }
    // Meanwhile the user may have picked a warehouse, or changed or removed the line.
    const lines = form.getFieldValue('lines') as readonly { readonly itemId: string }[];
    if (warehouseId === null || !isEmpty() || !lines.some((line) => line.itemId === itemId)) return;
    setFieldFromCode(form, 'warehouseId', warehouseId);
  };

  return (itemId) => {
    void prefill(itemId);
  };
}

/**
 * The same for documents with a warehouse on every line (`fgLines[2].warehouseId`): choosing an item
 * fills that line's warehouse while it is empty. `arrayName` is the lines' field, e.g. `fgLines`.
 * `takesStockOut`: the line takes the item out of stock (raw material), as above.
 */
export function useLineWarehousePrefill(
  form: WarehousePrefillForm,
): (arrayName: string, itemId: string, index: number, takesStockOut: boolean) => void {
  const queryClient = useQueryClient();
  const canReadItems = useCanReadItems();

  const prefill = async (line: string, itemId: string, takesStockOut: boolean) => {
    const isEmpty = () => form.getFieldValue(`${line}.warehouseId`) === '';
    if (!canReadItems || !isEmpty()) return;
    let warehouseId: string | null;
    try {
      warehouseId = await usableDefaultWarehouse(queryClient, itemId, () => takesStockOut);
    } catch {
      return;
    }
    // Meanwhile the user may have picked a warehouse, or changed or removed the line.
    if (warehouseId === null || !isEmpty()) return;
    if (form.getFieldValue(`${line}.itemId`) !== itemId) return;
    setFieldFromCode(form, `${line}.warehouseId`, warehouseId);
  };

  return (arrayName, itemId, index, takesStockOut) => {
    void prefill(`${arrayName}[${String(index)}]`, itemId, takesStockOut);
  };
}
