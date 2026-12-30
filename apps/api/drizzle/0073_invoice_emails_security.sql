-- Invoice emails (owner, 2026-12-30): Row-Level Security on the new company table `invoice_emails`
-- (multi-tenant-rules skill; as 0059).
ALTER TABLE "invoice_emails" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "invoice_emails" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "invoice_emails_tenant_isolation" ON "invoice_emails"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
-- The worker must find which companies have an email waiting. Its own connection (never the tenant
-- role that every company transaction runs as) may read waiting rows; FORCE would hide them from an
-- owner that is not a superuser. It can change nothing: writes need the company, as above.
CREATE POLICY "invoice_emails_worker_waiting" ON "invoice_emails"
  FOR SELECT
  USING (current_user <> 'small_erp_app' AND "status" = 'PENDING');
