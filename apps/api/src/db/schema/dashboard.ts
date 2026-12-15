/**
 * Dashboard (REMAINING-WORK item 7): each user's own arrangement of the dashboard widgets.
 *
 * - One row per user (`unique(company_id, user_id)`), written only by that user through the API;
 *   no row = the user still sees their default preset.
 * - `layout` holds `[{ i, x, y, w, h }]` (shared `dashboardLayoutItemsSchema`). It is re-checked
 *   and cleaned on every read (`normalizeLayout`): widgets removed from the catalogue or no longer
 *   permitted are dropped there, so the JSON never needs a data migration.
 * - `preset` is the preset the layout started from (fixed list `DASHBOARD_PRESET_IDS` in the shared
 *   contract, mirrored by the CHECK constraint).
 *
 * A company table: `company_id` + index + RLS (custom migration after the generated one).
 */
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';

export const userDashboardLayouts = pgTable(
  'user_dashboard_layouts',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    preset: text('preset').notNull(),
    layout: jsonb('layout').$type<unknown>().notNull(),
    ...auditTimestamps(),
  },
  (t) => [
    index('user_dashboard_layouts_company_id_idx').on(t.companyId),
    uniqueIndex('user_dashboard_layouts_company_user_uq').on(t.companyId, t.userId),
    check(
      'user_dashboard_layouts_preset_ck',
      sql`${t.preset} in ('owner', 'sales', 'store', 'accounts', 'production')`,
    ),
    check('user_dashboard_layouts_layout_ck', sql`jsonb_typeof(${t.layout}) = 'array'`),
  ],
);
