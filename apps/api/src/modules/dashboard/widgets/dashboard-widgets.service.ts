/**
 * Loads one widget's data: its loader in ONE read-only tenant transaction, with today's date in
 * India. Not audited (looking is never audited; reports audit only exports).
 */
import type { DashboardWidgetDataOf, DashboardWidgetId } from '@erp/shared';
import { todayInIndia } from '../../../core/dates/india-date.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { WIDGET_LOADERS } from './widget-loaders.js';

export function loadWidget<Id extends DashboardWidgetId>(
  ctx: ServiceContext,
  id: Id,
  now: Date = new Date(),
): Promise<DashboardWidgetDataOf<Id>> {
  const loader = WIDGET_LOADERS[id];
  const widgetCtx = { today: todayInIndia(now), userId: ctx.scope.userId };
  return withTenant(ctx.db, ctx.scope.companyId, (t) => loader(t, widgetCtx));
}
