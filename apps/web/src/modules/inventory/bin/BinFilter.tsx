import { UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import type { UrlFilters } from '@/components/document/use-document-list';
import { binOptionsSource, useWarehouseUsesBins } from './bin.api';

/**
 * The bin filter of a stock report (`?binId=`): shown only once a warehouse that uses bins is
 * chosen (`?warehouseId=`), offering that warehouse's bins.
 */
export function BinFilter({ urlFilters }: { urlFilters: UrlFilters<'warehouseId' | 'binId'> }) {
  const warehouseId = urlFilters.values.warehouseId;
  const usesBins = useWarehouseUsesBins(warehouseId);
  if (warehouseId === undefined || usesBins !== true) return null;
  return (
    <UrlFilterCombobox
      urlFilters={urlFilters}
      name="binId"
      source={binOptionsSource(warehouseId)}
      placeholder="All bins"
    />
  );
}
