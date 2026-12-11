-- Daily Production Entry (2026-12-11).
-- 1. Row-Level Security on the two new company tables (multi-tenant-rules skill). Same pattern as
--    0003 / 0006 / 0008 / 0012.
-- 2. The `production.dailyProduction` screen was added to the permission registry. New companies get
--    it through DEFAULT_ROLES (Manager = every non-settings permission). Existing companies' default
--    Manager role gets the same 6 permissions here; Admin has every permission; Staff and custom
--    roles are left to the company admin (same rule as 0009 / 0013).
ALTER TABLE "production_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "production_entries_tenant_isolation" ON "production_entries"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "production_entry_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_entry_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "production_entry_lines_tenant_isolation" ON "production_entry_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('production.dailyProduction.view'),
  ('production.dailyProduction.create'),
  ('production.dailyProduction.edit'),
  ('production.dailyProduction.post'),
  ('production.dailyProduction.cancel'),
  ('production.dailyProduction.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
