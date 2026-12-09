-- Purchase + Inventory screens were added to the permission registry (2026-12-09). New companies
-- get them through DEFAULT_ROLES (Manager = every non-settings permission). Existing companies'
-- default Manager role gets the same 42 permissions here; Admin has every permission;
-- Staff and custom roles are left to the company admin.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('purchase.order.view'),
  ('purchase.order.create'),
  ('purchase.order.edit'),
  ('purchase.order.post'),
  ('purchase.order.cancel'),
  ('purchase.order.export'),
  ('purchase.receipt.view'),
  ('purchase.receipt.create'),
  ('purchase.receipt.edit'),
  ('purchase.receipt.post'),
  ('purchase.receipt.cancel'),
  ('purchase.receipt.export'),
  ('purchase.bill.view'),
  ('purchase.bill.create'),
  ('purchase.bill.edit'),
  ('purchase.bill.post'),
  ('purchase.bill.cancel'),
  ('purchase.bill.export'),
  ('purchase.return.view'),
  ('purchase.return.create'),
  ('purchase.return.edit'),
  ('purchase.return.post'),
  ('purchase.return.cancel'),
  ('purchase.return.export'),
  ('inventory.openingStock.view'),
  ('inventory.openingStock.create'),
  ('inventory.openingStock.edit'),
  ('inventory.openingStock.post'),
  ('inventory.openingStock.cancel'),
  ('inventory.openingStock.export'),
  ('inventory.adjustment.view'),
  ('inventory.adjustment.create'),
  ('inventory.adjustment.edit'),
  ('inventory.adjustment.post'),
  ('inventory.adjustment.cancel'),
  ('inventory.adjustment.export'),
  ('inventory.stockLedger.view'),
  ('inventory.stockLedger.export'),
  ('inventory.stockOnHand.view'),
  ('inventory.stockOnHand.export'),
  ('inventory.lowStock.view'),
  ('inventory.lowStock.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
