ALTER TABLE "lead_stages" ADD COLUMN "is_quotation_stage" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_stages_company_quotation_uq" ON "lead_stages" USING btree ("company_id") WHERE "lead_stages"."is_quotation_stage";--> statement-breakpoint
ALTER TABLE "lead_stages" ADD CONSTRAINT "lead_stages_quotation_open_ck" CHECK (not "lead_stages"."is_quotation_stage" or "lead_stages"."kind" = 'OPEN');--> statement-breakpoint
-- Data (owner, 2026-12-23): creating a quotation moves its lead to the company's quotation stage.
-- Existing companies start with their open stage named "Proposal" (the name is unique per company
-- in any case, so at most one row each). A company without it has none: its leads do not move
-- until it chooses a stage in Company settings → CRM. FORCE RLS: one pass per company, with
-- app.company_id set (local to this transaction).
DO $$
DECLARE
  company record;
BEGIN
  FOR company IN SELECT "id" FROM "companies" LOOP
    PERFORM set_config('app.company_id', company."id"::text, true);
    UPDATE "lead_stages"
    SET "is_quotation_stage" = true
    WHERE "company_id" = company."id" AND "kind" = 'OPEN' AND lower("name") = 'proposal';
  END LOOP;
  PERFORM set_config('app.company_id', '', true);
END $$;
