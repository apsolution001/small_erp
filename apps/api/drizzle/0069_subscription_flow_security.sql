-- Custom migration (hand-written by design: drizzle-kit has no DSL for grants or RLS).
-- Subscription flow (owner 2026-12-29). Tables come from 0068; same rules as 0035.
--
-- 1. No company data an organization may read: the tenant role gets no privileges at all.
REVOKE ALL ON "signup_requests" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "platform_billing_settings" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "gateway_plans" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "gateway_events" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "billing_emails" FROM small_erp_app;
--> statement-breakpoint
ALTER TABLE "billing_emails" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 2. An organization may READ its own billing details and auto-renewals, never write them. RLS is
--    enabled but not forced: billing code works on the owner connection (see 0035).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "company_billing_details" FROM small_erp_app;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "gateway_subscriptions" FROM small_erp_app;
--> statement-breakpoint
ALTER TABLE "company_billing_details" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "company_billing_details_tenant_read" ON "company_billing_details" FOR SELECT
  TO small_erp_app
  USING ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "gateway_subscriptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "gateway_subscriptions_tenant_read" ON "gateway_subscriptions" FOR SELECT
  TO small_erp_app
  USING ("company_id" = app_current_company());
