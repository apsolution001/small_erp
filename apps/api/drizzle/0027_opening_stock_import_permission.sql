-- Excel import (README Phase 3): Opening Stock got an `import` action in the permission registry
-- (2026-12-11). The masters' `…import` permissions already existed (0003). New companies get it
-- through DEFAULT_ROLES (Manager = every non-settings permission). Existing companies' default
-- Manager role gets it here; Admin has every permission; Staff and custom roles are left to the
-- company admin.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('inventory.openingStock.import')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
