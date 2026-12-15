/**
 * What a dashboard widget's API side is: ONE loader function. Everything else of its route (path,
 * permission, tenant transaction, answer schema) comes from the shared definition
 * (`dashboard-widgets.routes.ts`).
 *
 * A loader runs inside the request's tenant transaction (`t`): every query filters by
 * `t.companyId` (RLS is the second net), reads only, and stays a cheap aggregate (the dashboard
 * loads every widget at once).
 */
import type { DashboardWidgetDataOf, DashboardWidgetId } from '@erp/shared';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface WidgetContext {
  /** Today's date in India, `YYYY-MM-DD` (one value per request: every widget agrees on it). */
  readonly today: string;
  /** The signed-in user (for "my …" widgets). */
  readonly userId: string;
}

export type WidgetLoader<Id extends DashboardWidgetId> = (
  t: TenantTx,
  ctx: WidgetContext,
) => Promise<DashboardWidgetDataOf<Id>>;

/** One loader per catalogue widget (a missing one is a compile error). */
export type WidgetLoaders = { readonly [Id in DashboardWidgetId]: WidgetLoader<Id> };
