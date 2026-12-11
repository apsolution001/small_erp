-- The `print` action was added to the permission registry for Purchase orders (2026-12-11, Phase 3
-- "Document printing"). New companies get it through DEFAULT_ROLES (Manager = every non-settings
-- permission). Existing companies' default Manager role gets it here; Admin has every permission;
-- Staff and custom roles are left to the company admin.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'purchase.order.print'
FROM "roles" r
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
