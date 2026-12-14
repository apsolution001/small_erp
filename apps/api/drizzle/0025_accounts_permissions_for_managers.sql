-- Accounts screens were added to the permission registry (2026-12-11). New companies get them
-- through DEFAULT_ROLES (Manager = every non-settings permission). Existing companies' default
-- Manager role gets the same 12 permissions here; Admin has every permission; Staff and custom
-- roles are left to the company admin.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('accounts.payment.view'),
  ('accounts.payment.create'),
  ('accounts.payment.edit'),
  ('accounts.payment.post'),
  ('accounts.payment.cancel'),
  ('accounts.payment.export'),
  ('accounts.ledger.view'),
  ('accounts.ledger.export'),
  ('accounts.outstanding.view'),
  ('accounts.outstanding.export'),
  ('accounts.gstTds.view'),
  ('accounts.gstTds.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
