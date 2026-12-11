-- Enable RLS on projects and project_tasks
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_tasks" ENABLE ROW LEVEL SECURITY;

-- RLS policy for projects: tenant isolation
CREATE POLICY "projects_tenant_isolation" ON "projects" AS (permissive) FOR (all)
	USING (
		"company_id" = current_setting('app.current_company_id')::uuid
	);

-- RLS policy for project_tasks: tenant isolation
CREATE POLICY "project_tasks_tenant_isolation" ON "project_tasks" AS (permissive) FOR (all)
	USING (
		"company_id" = current_setting('app.current_company_id')::uuid
	);

-- Add projects permissions for managers (all project actions)
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'masters.project.view'
FROM "role" r
WHERE r."name" = 'Manager' AND r."role_type" = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'masters.project.create'
FROM "role" r
WHERE r."name" = 'Manager' AND r."role_type" = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'masters.project.edit'
FROM "role" r
WHERE r."name" = 'Manager' AND r."role_type" = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'masters.project.deactivate'
FROM "role" r
WHERE r."name" = 'Manager' AND r."role_type" = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'masters.project.export'
FROM "role" r
WHERE r."name" = 'Manager' AND r."role_type" = 'manager'
ON CONFLICT DO NOTHING;

-- Add projects permissions for staff (view and create only)
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'masters.project.view'
FROM "role" r
WHERE r."name" = 'Staff' AND r."role_type" = 'staff'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'masters.project.create'
FROM "role" r
WHERE r."name" = 'Staff' AND r."role_type" = 'staff'
ON CONFLICT DO NOTHING;
