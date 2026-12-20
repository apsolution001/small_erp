/**
 * The party record a document reads: its default payment term (prefilled on the form) and its
 * state, which decides CGST + SGST or IGST of the amount preview.
 *
 * - Purchase documents: the supplier, `GET /masters/suppliers/:id` (its `address.stateCode`).
 * - Sales documents: the customer, `GET /masters/customers/:id` (its BILLING state,
 *   `billing.stateCode`; owner decision 2026-12-11).
 *
 * Each is read from its master route, sharing that master screen's cache (so it is parsed with the
 * same detail schema the screen uses: one record, with its contact persons). The route needs
 * `masters.supplier.view` / `masters.customer.view`; without it nothing is requested: no prefill,
 * and the preview shows one "GST" figure. The server sets the real tax mode on save either way.
 */
import {
  customerDetailSchema,
  supplierDetailSchema,
  type Customer,
  type Supplier,
} from '@erp/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { usePermission } from '@/core/permissions/use-permission';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';

/** API paths of the masters (`supplierApi` / `customerApi` use the same paths and cache keys). */
const SUPPLIERS_PATH = '/masters/suppliers';
const CUSTOMERS_PATH = '/masters/customers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------- supplier (purchase documents) ----------

function supplierQuery(id: string) {
  return {
    queryKey: supplierApi.keys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`${SUPPLIERS_PATH}/${id}`, supplierDetailSchema, { signal }),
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

// ---------- customer (sales documents) ----------

function customerQuery(id: string) {
  return {
    queryKey: customerApi.keys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`${CUSTOMERS_PATH}/${id}`, customerDetailSchema, { signal }),
  };
}

export function useCanReadCustomers(): boolean {
  return usePermission('masters.customer.view');
}

/** The chosen customer's record; `undefined` while none, loading, or not readable. */
export function useCustomerRecord(customerId: string): Customer | undefined {
  const canRead = useCanReadCustomers();
  const query = useQuery({
    ...customerQuery(customerId),
    enabled: canRead && UUID.test(customerId),
  });
  return canRead ? query.data : undefined;
}

/** Reads a customer for a prefill (cached like the Customers screen). Rejects with the API error. */
export function fetchCustomer(queryClient: QueryClient, id: string): Promise<Customer> {
  return queryClient.query(customerQuery(id));
}

/**
 * The customer state that decides the GST split of a sales document's preview: the BILLING state
 * of the chosen customer's record, else the saved document's customer state when the same customer
 * is still chosen (the user may not read customers), else unknown.
 */
export function customerGstState(
  customer: Customer | undefined,
  saved: { readonly id: string; readonly stateCode: string } | null | undefined,
  customerId: string,
): string | undefined {
  if (customer !== undefined) return customer.billing.stateCode;
  return saved?.id === customerId ? saved.stateCode : undefined;
}
