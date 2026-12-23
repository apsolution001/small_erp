-- Row-Level Security on the production template tables (multi-tenant-rules skill; as 0059).
ALTER TABLE "production_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "production_templates_tenant_isolation" ON "production_templates"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "production_template_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_template_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "production_template_lines_tenant_isolation" ON "production_template_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
