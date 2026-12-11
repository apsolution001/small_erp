-- Stock Transfer: Row-Level Security on both new company tables (multi-tenant-rules skill; same
-- pattern as 0003 / 0006 / 0008 / 0012), then the new `inventory.stockTransfer` screen for the
-- default Manager role of existing companies (same rule as 0013: new companies get it through
-- DEFAULT_ROLES, Admin has every permission, Staff and custom roles are left to the company admin).
-- The `stockTransfer` document prefix (STR) needs no seed: it has been in DOCUMENT_TYPES since the
-- first contracts, so every company got it at sign-up.
ALTER TABLE "stock_transfers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_transfers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_transfers_tenant_isolation" ON "stock_transfers"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_transfer_lines_tenant_isolation" ON "stock_transfer_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('inventory.stockTransfer.view'),
  ('inventory.stockTransfer.create'),
  ('inventory.stockTransfer.edit'),
  ('inventory.stockTransfer.post'),
  ('inventory.stockTransfer.cancel'),
  ('inventory.stockTransfer.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
