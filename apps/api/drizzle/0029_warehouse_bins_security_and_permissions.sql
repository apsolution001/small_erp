-- Bins (REMAINING-WORK item 9): Row-Level Security on the new `bins` company table
-- (multi-tenant-rules skill; same pattern as 0003 / 0006 / 0018), then the new `inventory.bin`
-- screen for the default Manager role of existing companies (same rule as 0013 / 0018: new
-- companies get it through DEFAULT_ROLES, Admin has every permission, Staff and custom roles are
-- left to the company admin).
ALTER TABLE "bins" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bins" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bins_tenant_isolation" ON "bins"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('inventory.bin.view'),
  ('inventory.bin.create'),
  ('inventory.bin.edit'),
  ('inventory.bin.deactivate'),
  ('inventory.bin.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
