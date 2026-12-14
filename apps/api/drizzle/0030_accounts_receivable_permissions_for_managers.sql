-- The Receipts screen was added to the permission registry (accounts part 2, receivables). New
-- companies get it through DEFAULT_ROLES (Manager = every non-settings permission). Existing
-- companies' default Manager role gets the same 6 permissions here; Admin has every permission;
-- Staff and custom roles are left to the company admin. Ledger and Outstanding keep their
-- existing permissions (the customer side is a party type of the same reports).
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('accounts.receipt.view'),
  ('accounts.receipt.create'),
  ('accounts.receipt.edit'),
  ('accounts.receipt.post'),
  ('accounts.receipt.cancel'),
  ('accounts.receipt.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
