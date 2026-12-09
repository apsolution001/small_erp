import type { RouteObject } from 'react-router';

/** `/purchase/orders/*`, registered in core/router.tsx; pages are being built (purchase + inventory wave). */
export const purchaseOrderRoutes: RouteObject = { path: 'orders', children: [] };
