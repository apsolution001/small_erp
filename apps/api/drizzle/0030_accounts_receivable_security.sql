-- Accounts (receivable side): Row-Level Security on the new company tables (multi-tenant-rules skill).
-- Same pattern as 0003 / 0006 / 0008 / 0012 / 0024.
ALTER TABLE "receipts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "receipts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "receipts_tenant_isolation" ON "receipts"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "receipt_allocations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "receipt_allocations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "receipt_allocations_tenant_isolation" ON "receipt_allocations"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
