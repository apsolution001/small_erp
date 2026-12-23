-- Shift master (owner, 2026-12-23).
-- 1. Row-Level Security on the new `shifts` company table (multi-tenant-rules skill; as 0033).
-- 2. The `masters.shift` screen for the default Manager role of existing companies (new companies get
--    it through DEFAULT_ROLES, Admin has every permission, Staff and custom roles are left to the
--    company admin).
-- 3. The shift typed as free text on saved production entries becomes a shift of the company, and the
--    entry points to it. The text column is dropped in the next migration.
ALTER TABLE "shifts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "shifts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "shifts_tenant_isolation" ON "shifts"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('masters.shift.view'),
  ('masters.shift.create'),
  ('masters.shift.edit'),
  ('masters.shift.deactivate'),
  ('masters.shift.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- FORCE RLS: one pass per company, with app.company_id set (local to this transaction).
DO $$
DECLARE
  company record;
BEGIN
  FOR company IN SELECT "id" FROM "companies" LOOP
    PERFORM set_config('app.company_id', company."id"::text, true);
    INSERT INTO "shifts" ("company_id", "name", "created_by", "updated_by")
    SELECT DISTINCT ON (lower(btrim(entry."shift")))
      entry."company_id", btrim(entry."shift"), entry."created_by", entry."created_by"
    FROM "production_entries" AS entry
    WHERE entry."company_id" = company."id" AND btrim(entry."shift") <> ''
    ORDER BY lower(btrim(entry."shift")), entry."created_at";
    UPDATE "production_entries" AS entry
    SET "shift_id" = shift."id"
    FROM "shifts" AS shift
    WHERE entry."company_id" = company."id" AND shift."company_id" = company."id"
      AND lower(shift."name") = lower(btrim(entry."shift"));
  END LOOP;
  PERFORM set_config('app.company_id', '', true);
END $$;
