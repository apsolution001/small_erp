-- Sales screens were added to the permission registry (2026-12-11). New companies get them
-- through DEFAULT_ROLES (Manager = every non-settings permission). Existing companies'
-- default Manager role gets the same 30 permissions here; Admin has every permission;
-- Staff and custom roles are left to the company admin.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('sales.quotation.view'),
  ('sales.quotation.create'),
  ('sales.quotation.edit'),
  ('sales.quotation.post'),
  ('sales.quotation.cancel'),
  ('sales.quotation.export'),
  ('sales.order.view'),
  ('sales.order.create'),
  ('sales.order.edit'),
  ('sales.order.post'),
  ('sales.order.cancel'),
  ('sales.order.export'),
  ('sales.deliveryChallan.view'),
  ('sales.deliveryChallan.create'),
  ('sales.deliveryChallan.edit'),
  ('sales.deliveryChallan.post'),
  ('sales.deliveryChallan.cancel'),
  ('sales.deliveryChallan.export'),
  ('sales.invoice.view'),
  ('sales.invoice.create'),
  ('sales.invoice.edit'),
  ('sales.invoice.post'),
  ('sales.invoice.cancel'),
  ('sales.invoice.export'),
  ('sales.return.view'),
  ('sales.return.create'),
  ('sales.return.edit'),
  ('sales.return.post'),
  ('sales.return.cancel'),
  ('sales.return.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
