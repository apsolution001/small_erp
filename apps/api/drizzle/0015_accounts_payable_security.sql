-- Accounts (payable side): Row-Level Security on the new company tables (multi-tenant-rules skill).
-- Same pattern as 0003 / 0006 / 0008 / 0012.
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "payments_tenant_isolation" ON "payments"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "payment_allocations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_allocations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "payment_allocations_tenant_isolation" ON "payment_allocations"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
