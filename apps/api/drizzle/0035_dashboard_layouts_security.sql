-- Dashboard (REMAINING-WORK item 7): Row-Level Security on the new `user_dashboard_layouts`
-- company table (multi-tenant-rules skill; same pattern as 0003 / 0030 / 0033). The tenant role
-- `small_erp_app` already gets SELECT / INSERT / UPDATE / DELETE on it through the default
-- privileges of 0003, so no GRANT is needed. No permission keys: a user's own layout is open to
-- every signed-in user (the API scopes it to the session's user and company); each widget's data
-- needs its screen's `view` permission, which already exists.
ALTER TABLE "user_dashboard_layouts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_dashboard_layouts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "user_dashboard_layouts_tenant_isolation" ON "user_dashboard_layouts"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
