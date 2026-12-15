/**
 * THE widget catalogue: every dashboard widget, one file each in `widgets/`, in display order.
 *
 * ── Recipe: adding a widget (3 small files, 3 one-line registrations) ──────────────────────────
 *
 * Pick a kebab-case id, e.g. `purchase-this-month`, a kind (`card` | `chart` | `list`, see
 * `widget-data.ts` for the data shape of each) and the SCREENS key whose `view` permission shows it.
 * The id is the file name in all three layers and the API path segment. No migration, no new
 * permission key, no new route file, no new React component (unless the kind's renderer can't
 * show it).
 *
 * 1. Shared definition: `packages/shared/src/dashboard/widgets/<id>.ts`
 *
 *      export const purchaseThisMonthWidget = defineDashboardWidget({
 *        id: 'purchase-this-month',
 *        title: 'Purchase this month',
 *        description: 'Posted purchase bills, including GST',
 *        kind: 'card',
 *        screen: 'purchase.bill',
 *        presets: ['owner', 'accounts'],      // presets that place it (cards first, then charts, lists)
 *        // size: { w: 4 },                   // only to differ from DEFAULT_WIDGET_SIZES[kind]
 *      });
 *
 *    + ONE line in `DASHBOARD_WIDGETS` below (the key = the id). Its position = its order in
 *    presets and in the "Add widget" list.
 *
 * 2. API loader: `apps/api/src/modules/dashboard/widgets/<id>.widget.ts`
 *
 *      export const purchaseThisMonth: WidgetLoader<'purchase-this-month'> = async (
 *        t,                    // TenantTx of the session company (read only)
 *        { today, userId },    // today in India `YYYY-MM-DD`; the signed-in user ("my …" widgets)
 *      ) => {
 *        …ONE cheap aggregate query on `t` (always `where company_id = t.companyId`)…
 *        return { value, unit: 'money', details: [...] };   // typed by the widget's kind
 *      };
 *
 *    Helpers already there: `currentMonth` / `lastMonths` / `addDays` (`dashboard-dates.ts`),
 *    `salesByMonth` (`sales-totals.repo.ts`), `purchaseByMonth` (`purchase-totals.repo.ts`),
 *    `outstandingTotals` (`outstanding-totals.repo.ts`). A list returns at most
 *    `LIST_WIDGET_MAX_ROWS` rows plus `total`.
 *
 *    + ONE line in `WIDGET_LOADERS` (`widgets/widget-loaders.ts`). The route
 *    `GET /api/dashboard/widgets/<id>`, its permission (`<screen>.view`), the tenant transaction and
 *    the answer schema are generated from the definition: write no route. Reuse a feature's repo
 *    function when one exists (low stock reuses `countLowStock`).
 *
 * 3. Web view: `apps/web/src/modules/dashboard/widgets/<id>.ts` (`.tsx` only with a custom `Body`)
 *
 *      export const purchaseThisMonthView = defineWidgetView({ id: 'purchase-this-month' });
 *
 *    + ONE line in `WIDGET_VIEWS` (`widgets/widget-views.ts`). The kind's renderer draws it and the
 *    header links to the widget screen's menu page; set `href` for another page (e.g.
 *    `'/accounts/outstanding?partyType=CUSTOMER'`), `rowHref` for list rows (e.g.
 *    `(id) => '/sales/quotations/' + id`), or `Body` for a custom body.
 *
 * 4. Tests (by the tester): the loader's figures, its permission (403 without `<screen>.view`) and
 *    another company's data never counted.
 *
 * The compiler enforces steps 2 and 3: the API and web registries are typed
 * `Record<DashboardWidgetId, …>`, so a catalogue entry without a loader or a view does not build.
 */
import { z } from 'zod';
import { permissionKey, type PermissionKey } from '../core/permissions.js';
import type { WidgetDataByKind } from './widget-data.js';
import type { DashboardWidgetDefinition } from './widget-definition.js';
import { lowStockCountWidget } from './widgets/low-stock-count.js';
import { payablesOutstandingWidget } from './widgets/payables-outstanding.js';
import { receivablesOutstandingWidget } from './widgets/receivables-outstanding.js';
import { salesLast6MonthsWidget } from './widgets/sales-last-6-months.js';
import { salesThisMonthWidget } from './widgets/sales-this-month.js';
import { purchaseThisMonthWidget } from './widgets/purchase-this-month.js';
import { pendingPurchaseOrdersWidget } from './widgets/pending-purchase-orders.js';
import { todaysGrnsWidget } from './widgets/todays-grns.js';
import { stockTransfersWidget } from './widgets/stock-transfers.js';
import { todaysProductionWidget } from './widgets/todays-production.js';
import { pendingSalesOrdersWidget } from './widgets/pending-sales-orders.js';
import { todasChallansWidget } from './widgets/todays-challans.js';
import { myQuotationsWidget } from './widgets/my-quotations.js';
import { followUpsDueWidget } from './widgets/follow-ups-due.js';
import { pipelineWidget } from './widgets/pipeline.js';

export const DASHBOARD_WIDGETS = {
  'sales-this-month': salesThisMonthWidget,
  'receivables-outstanding': receivablesOutstandingWidget,
  'payables-outstanding': payablesOutstandingWidget,
  'low-stock-count': lowStockCountWidget,
  'sales-last-6-months': salesLast6MonthsWidget,
  'purchase-this-month': purchaseThisMonthWidget,
  'pending-purchase-orders': pendingPurchaseOrdersWidget,
  'todays-grns': todaysGrnsWidget,
  'stock-transfers': stockTransfersWidget,
  'todays-production': todaysProductionWidget,
  'pending-sales-orders': pendingSalesOrdersWidget,
  'todays-challans': todasChallansWidget,
  'my-quotations': myQuotationsWidget,
  'follow-ups-due': followUpsDueWidget,
  pipeline: pipelineWidget,
} as const satisfies Record<string, DashboardWidgetDefinition>;

export type DashboardWidgetId = keyof typeof DASHBOARD_WIDGETS;

/** Every widget id, in catalogue order. */
export const DASHBOARD_WIDGET_IDS = Object.keys(DASHBOARD_WIDGETS) as [
  DashboardWidgetId,
  ...DashboardWidgetId[],
];

const KEBAB_CASE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// A wrong key or id is a programming error: fail on first import (and in every test), not later.
for (const [key, widget] of Object.entries(DASHBOARD_WIDGETS) as [
  string,
  DashboardWidgetDefinition,
][]) {
  if (widget.id !== key || !KEBAB_CASE.test(key)) {
    throw new Error(
      `Dashboard widget "${key}": the key must be its kebab-case id ("${widget.id}")`,
    );
  }
}

export const dashboardWidgetIdSchema = z.enum(DASHBOARD_WIDGET_IDS);

export type DashboardWidgetKindOf<Id extends DashboardWidgetId> =
  (typeof DASHBOARD_WIDGETS)[Id]['kind'];

/** The data answer of one widget, typed by its kind. */
export type DashboardWidgetDataOf<Id extends DashboardWidgetId> =
  WidgetDataByKind[DashboardWidgetKindOf<Id>];

export function dashboardWidget(id: DashboardWidgetId): DashboardWidgetDefinition {
  return DASHBOARD_WIDGETS[id];
}

/** The permission that shows a widget: its screen's `view`. */
export function widgetPermission(id: DashboardWidgetId): PermissionKey {
  return permissionKey(DASHBOARD_WIDGETS[id].screen, 'view');
}

/**
 * The widgets a user may see, in catalogue order. `can` is the caller's permission check (the API's
 * and the web app's both treat Admin as having every permission).
 */
export function allowedWidgets(can: (permission: PermissionKey) => boolean): DashboardWidgetId[] {
  return DASHBOARD_WIDGET_IDS.filter((id) => can(widgetPermission(id)));
}
