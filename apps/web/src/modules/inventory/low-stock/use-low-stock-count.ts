import { lowStockCountSchema } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { usePermission } from '@/core/permissions/use-permission';
import { lowStockCountKey } from './low-stock.api';

/**
 * How many items are below their reorder level, for the Low Stock menu badge
 * (`GET /inventory/low-stock/count`). The count reveals stock information, so it is only requested
 * with `inventory.lowStock.view` (the API refuses it otherwise). `undefined` while not allowed,
 * loading or failed: the menu then shows no badge.
 *
 * Its key is under `['inventory']`, which every stock-moving document refreshes after post / cancel.
 * Other users' postings show when the user comes back to the tab.
 */
export function useLowStockCount(): number | undefined {
  const allowed = usePermission('inventory.lowStock.view');
  const count = useQuery({
    queryKey: lowStockCountKey,
    queryFn: ({ signal }) => api.get('/inventory/low-stock/count', lowStockCountSchema, { signal }),
    enabled: allowed,
    refetchOnWindowFocus: true,
  });
  return allowed ? count.data?.count : undefined;
}
