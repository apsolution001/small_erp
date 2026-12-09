-- Core engines + CRM: Row-Level Security on every new company table (multi-tenant-rules skill).
-- Same pattern as 0003 / 0006.
ALTER TABLE "stock_ledger" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_ledger" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_ledger_tenant_isolation" ON "stock_ledger"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "stock_balances" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_balances" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_balances_tenant_isolation" ON "stock_balances"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "document_series" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "document_series" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "document_series_tenant_isolation" ON "document_series"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leads" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "leads_tenant_isolation" ON "leads"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "contacts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contacts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contacts_tenant_isolation" ON "contacts"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "follow_ups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "follow_ups" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "follow_ups_tenant_isolation" ON "follow_ups"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "opportunities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "opportunities" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "opportunities_tenant_isolation" ON "opportunities"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
