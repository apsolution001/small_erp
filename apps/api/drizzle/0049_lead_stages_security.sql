-- Lead stages (owner, 2026-12-23): Row-Level Security on the new company table
-- (multi-tenant-rules skill). Same pattern as 0003 / 0008.
ALTER TABLE "lead_stages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_stages" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lead_stages_tenant_isolation" ON "lead_stages"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
