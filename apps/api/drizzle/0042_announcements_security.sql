-- Custom migration (hand-written by design: drizzle-kit has no DSL for row-level security).
-- Announcements (C1 update banner + C2 What's new, owner 2026-12-16). Tables from 0041.
--
-- 1. Platform tables: the tenant role gets NO privileges (0003's default privileges granted them;
--    take them back, like 0035). Organization-side reads run on the API's own connection, always
--    filtered by the session's company, and select only the announcement's own fields.
REVOKE ALL ON "announcements" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "announcement_organizations" FROM small_erp_app;
--> statement-breakpoint
-- 2. Per-user dismissals: a company table (same pattern as 0003 / 0037). Rows are only inserted
--    (ON CONFLICT DO NOTHING needs INSERT only); the user cascade runs as the owner.
ALTER TABLE "announcement_dismissals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "announcement_dismissals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "announcement_dismissals_tenant_isolation" ON "announcement_dismissals"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "announcement_dismissals" FROM small_erp_app;
