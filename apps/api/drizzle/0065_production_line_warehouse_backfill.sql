-- Every production line has its own warehouse (owner, 2026-12-23). Saved lines take the entry's old
-- raw material warehouse (RM) or finished goods warehouse (FG, scrap); the next migration drops both.
-- FORCE RLS: one pass per company, with app.company_id set (local to this transaction).
DO $$
DECLARE
  company record;
BEGIN
  FOR company IN SELECT "id" FROM "companies" LOOP
    PERFORM set_config('app.company_id', company."id"::text, true);
    UPDATE "production_entry_lines" AS line
    SET "warehouse_id" =
      CASE WHEN line."kind" = 'RM' THEN entry."rm_warehouse_id" ELSE entry."fg_warehouse_id" END
    FROM "production_entries" AS entry
    WHERE line."company_id" = company."id" AND entry."company_id" = company."id"
      AND entry."id" = line."document_id";
  END LOOP;
  PERFORM set_config('app.company_id', '', true);
END $$;
