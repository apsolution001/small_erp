/**
 * Sales invoices: page paths (`/sales/invoices`). Other screens already link here (menu, stock ledger,
 * related documents), so the paths stay as they are when the API hooks, list config and status
 * kinds are added to this file (copy `sales/quotation/quotation.api.ts`).
 */
export const salesInvoicePaths = {
  list: '/sales/invoices',
  create: '/sales/invoices/new',
  view: (id: string) => `/sales/invoices/${id}`,
  edit: (id: string) => `/sales/invoices/${id}/edit`,
};
