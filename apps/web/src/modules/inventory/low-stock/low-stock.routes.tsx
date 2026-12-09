import type { RouteObject } from 'react-router';

/** `/inventory/low-stock/*`, registered in core/router.tsx; pages are being built (purchase + inventory wave). */
export const lowStockRoutes: RouteObject = { path: 'low-stock', children: [] };
