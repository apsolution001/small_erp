-- Custom migration (owner, 2026-12-20: contact persons are typed once). Before migration 0047
-- drops "contact_person" from customers and suppliers, each filled value becomes a contact person
-- of that customer / supplier, with the party's mobile and email (they were entered together).
-- It is the primary contact unless the party already has one; a customer that already has an
-- active contact of the same name gets no copy.
--
-- contacts, customers and suppliers use FORCE ROW LEVEL SECURITY, so the copy runs once per
-- company with app.company_id set to it (local to this migration's transaction), for any
-- migrating user. Every statement is safe on a fresh database (no rows: nothing to copy).
DO $$
DECLARE
  company record;
BEGIN
  FOR company IN SELECT "id" FROM "companies" LOOP
    PERFORM set_config('app.company_id', company."id"::text, true);

    INSERT INTO "contacts" (
      "company_id", "customer_id", "name", "mobile", "email", "is_primary",
      "created_by", "updated_by"
    )
    SELECT c."company_id", c."id", left(btrim(c."contact_person"), 100), c."mobile", c."email",
      NOT EXISTS (
        SELECT 1 FROM "contacts" p WHERE p."customer_id" = c."id" AND p."is_primary"
      ),
      c."updated_by", c."updated_by"
    FROM "customers" c
    WHERE c."company_id" = company."id"
      AND btrim(coalesce(c."contact_person", '')) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM "contacts" x
        WHERE x."customer_id" = c."id" AND x."is_active"
          AND lower(btrim(x."name")) = lower(btrim(c."contact_person"))
      );

    INSERT INTO "contacts" (
      "company_id", "supplier_id", "name", "mobile", "email", "is_primary",
      "created_by", "updated_by"
    )
    SELECT s."company_id", s."id", left(btrim(s."contact_person"), 100), s."mobile", s."email",
      true, s."updated_by", s."updated_by"
    FROM "suppliers" s
    WHERE s."company_id" = company."id"
      AND btrim(coalesce(s."contact_person", '')) <> '';
  END LOOP;
  PERFORM set_config('app.company_id', '', true);
END
$$;
