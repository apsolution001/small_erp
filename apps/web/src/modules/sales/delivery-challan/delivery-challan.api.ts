/**
 * Delivery challans: page paths (`/sales/delivery-challans`). Other screens already link here (menu, stock ledger,
 * related documents), so the paths stay as they are when the API hooks, list config and status
 * kinds are added to this file (copy `sales/quotation/quotation.api.ts`).
 */
export const deliveryChallanPaths = {
  list: '/sales/delivery-challans',
  create: '/sales/delivery-challans/new',
  view: (id: string) => `/sales/delivery-challans/${id}`,
  edit: (id: string) => `/sales/delivery-challans/${id}/edit`,
};
