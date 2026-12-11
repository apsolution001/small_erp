/**
 * Sales returns: page paths (`/sales/returns`). Other screens already link here (menu, stock ledger,
 * related documents), so the paths stay as they are when the API hooks, list config and status
 * kinds are added to this file (copy `sales/quotation/quotation.api.ts`).
 */
export const salesReturnPaths = {
  list: '/sales/returns',
  create: '/sales/returns/new',
  view: (id: string) => `/sales/returns/${id}`,
  edit: (id: string) => `/sales/returns/${id}/edit`,
};
