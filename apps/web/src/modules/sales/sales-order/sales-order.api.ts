/**
 * Sales orders: page paths (`/sales/orders`). Other screens already link here (menu, stock ledger,
 * related documents), so the paths stay as they are when the API hooks, list config and status
 * kinds are added to this file (copy `sales/quotation/quotation.api.ts`).
 */
export const salesOrderPaths = {
  list: '/sales/orders',
  create: '/sales/orders/new',
  view: (id: string) => `/sales/orders/${id}`,
  edit: (id: string) => `/sales/orders/${id}/edit`,
};
