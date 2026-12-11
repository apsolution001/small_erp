-- Projects: Row-Level Security on every new company table (multi-tenant-rules skill).
-- Same pattern as 0003 / 0006 / 0008 / 0012.
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "projects_tenant_isolation" ON "projects"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "project_tasks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_tasks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "project_tasks_tenant_isolation" ON "project_tasks"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
-- The Projects screen was added to the permission registry (2026-12-11). New companies get it
-- through DEFAULT_ROLES at sign-up (Manager = every non-settings permission; Staff = view only,
-- owner decision 2026-12-11). Existing companies' default Manager and Staff roles get the same
-- grants here; Admin needs nothing (it has every permission); custom roles are left to the
-- company admin.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('projects.project.view'),
  ('projects.project.create'),
  ('projects.project.edit'),
  ('projects.project.deactivate'),
  ('projects.project.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'projects.project.view'
FROM "roles" r
WHERE r."name" = 'Staff' AND r."is_default"
ON CONFLICT DO NOTHING;
