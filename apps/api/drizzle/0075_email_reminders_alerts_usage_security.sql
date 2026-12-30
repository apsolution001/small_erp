-- Low-stock alert emails and the email count (owner, 2026-12-30): Row-Level Security on the new
-- company tables (multi-tenant-rules skill; as 0073).
ALTER TABLE "low_stock_emails" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "low_stock_emails" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "low_stock_emails_tenant_isolation" ON "low_stock_emails"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
-- The worker must find which companies have an email waiting (same rule as invoice_emails, 0073).
CREATE POLICY "low_stock_emails_worker_waiting" ON "low_stock_emails"
  FOR SELECT
  USING (current_user <> 'small_erp_app' AND "status" = 'PENDING');
--> statement-breakpoint
ALTER TABLE "low_stock_alert_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "low_stock_alert_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "low_stock_alert_items_tenant_isolation" ON "low_stock_alert_items"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
-- What an organization may be charged for: a company transaction can add a row of its own company
-- and nothing else (no reading, changing or deleting). RLS is enabled but not forced, because the
-- platform counts every company on the API's own connection (as company_subscriptions, 0035).
REVOKE ALL ON "email_usage" FROM small_erp_app;
--> statement-breakpoint
GRANT INSERT ON "email_usage" TO small_erp_app;
--> statement-breakpoint
ALTER TABLE "email_usage" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "email_usage_tenant_insert" ON "email_usage" FOR INSERT
  TO small_erp_app
  WITH CHECK ("company_id" = app_current_company());
