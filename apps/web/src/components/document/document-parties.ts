/**
 * The supplier record a purchase document reads: its default payment term (prefilled on the form)
 * and its state (decides CGST + SGST or IGST of the amount preview).
 *
 * Read from the supplier master, `GET /masters/suppliers/:id`, sharing the Suppliers screen's cache.
 * That route needs `masters.supplier.view`; without it nothing is requested: no prefill, and the
 * preview shows one "GST" figure. The server sets the real tax mode on save either way.
 */
import { supplierSchema, type Supplier } from '@erp/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { usePermission } from '@/core/permissions/use-permission';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';

/** API path of the supplier master (`supplierApi` uses the same path and cache keys). */
const SUPPLIERS_PATH = '/masters/suppliers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function supplierQuery(id: string) {
  return {
    queryKey: supplierApi.keys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`${SUPPLIERS_PATH}/${id}`, supplierSchema, { signal }),
  };
}

export function useCanReadSuppliers(): boolean {
  return usePermission('masters.supplier.view');
}

/** The chosen supplier's record; `undefined` while none, loading, or not readable. */
export function useSupplierRecord(supplierId: string): Supplier | undefined {
  const canRead = useCanReadSuppliers();
  const query = useQuery({
    ...supplierQuery(supplierId),
    enabled: canRead && UUID.test(supplierId),
  });
  return canRead ? query.data : undefined;
}

/** Reads a supplier for a prefill (cached like the Suppliers screen). Rejects with the API error. */
export function fetchSupplier(queryClient: QueryClient, id: string): Promise<Supplier> {
  return queryClient.query(supplierQuery(id));
}
