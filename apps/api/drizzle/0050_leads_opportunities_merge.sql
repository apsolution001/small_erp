-- Custom migration (owner, 2026-12-23: leads and opportunities become ONE record, Odoo style).
-- Runs after 0048 (lead_stages + the new lead / quotation columns) and before 0051 (drops
-- leads.status, leads.converted_customer_id, quotations.opportunity_id and the opportunities table,
-- and makes leads.stage_id NOT NULL). Per company:
--
--   a. seed the default lead stages (DEFAULT_LEAD_STAGES in packages/shared crm/lead-stages.ts:
--      New, Contacted, Qualified, Proposal, Negotiation (OPEN), Won (WON), Lost (LOST)) when the
--      company has none. created_by / updated_by: the company's oldest Admin-role user (active
--      first), else its oldest user;
--   b. every lead gets the stage of its status (NEW → New, CONTACTED → Contacted, QUALIFIED →
--      Qualified, LOST → Lost, CONVERTED → Won), customer_id = converted_customer_id and, for
--      Won / Lost, closed_at = updated_at;
--   c. opportunities move into leads:
--      - an opportunity whose lead has EXACTLY ONE opportunity is MERGED into that lead: title,
--        expected value, close date; stage: the opportunity's Won / Lost wins, else a Won / Lost
--        lead keeps its stage, else the opportunity's stage (by name New / Proposal /
--        Negotiation); assigned_to = the opportunity owner when the lead has none; the
--        opportunity's notes are appended to the lead's; closed_at follows the stage chosen;
--      - every other opportunity becomes a NEW lead (same created_by / created_at): person,
--        company, mobile, email, source and customer copied from its lead; for a customer
--        opportunity: the customer's active primary contact person (else the customer name) as
--        the person, the customer name as the company, the customer's mobile / email, source
--        OTHER and customer_id = that customer;
--      the temp table "_opportunity_lead" keeps opportunity_id → lead_id;
--   d. quotations.lead_id from quotations.opportunity_id through that mapping;
--   e. role permissions: crm.opportunity.<action> becomes crm.lead.<action> (view, create, edit,
--      export: the actions both screens have), then every crm.opportunity.* row is removed;
--   f. the audit trail is NOT touched (write-only by design; old opportunity rows stay as they are
--      and are simply not shown on the lead timeline).
--
-- lead_stages, leads, opportunities, quotations, roles, role_permissions and contacts use FORCE
-- ROW LEVEL SECURITY (role_permissions through its role), so the work runs once per company with
-- app.company_id set to it (local to the migration's transaction), for any migrating user. Every
-- statement is safe on a fresh database (no rows: nothing to do). The pre-0051 checks stay
-- satisfied: leads.status / converted_customer_id are left as they are on existing leads, and new
-- leads are written with status NEW and no converted customer.
CREATE TEMP TABLE "_opportunity_lead" (
  "opportunity_id" uuid PRIMARY KEY,
  "lead_id" uuid NOT NULL,
  "merged" boolean NOT NULL
) ON COMMIT DROP;
--> statement-breakpoint
DO $$
DECLARE
  company record;
  actor uuid;
  s_first uuid;
  s_new uuid;
  s_contacted uuid;
  s_qualified uuid;
  s_proposal uuid;
  s_negotiation uuid;
  s_won uuid;
  s_lost uuid;
BEGIN
  FOR company IN SELECT "id" FROM "companies" LOOP
    PERFORM set_config('app.company_id', company."id"::text, true);

    -- a. default stages
    SELECT u."id" INTO actor
    FROM "user" u
    LEFT JOIN "roles" r ON r."id" = u."role_id" AND r."company_id" = u."company_id"
    WHERE u."company_id" = company."id"
    ORDER BY coalesce(r."is_admin", false) DESC, u."is_active" DESC, u."created_at", u."id"
    LIMIT 1;

    IF actor IS NULL THEN
      -- No user: the company cannot own leads or opportunities (created_by is a user of it).
      RAISE NOTICE 'Company % has no user: no lead stages seeded', company."id";
      CONTINUE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM "lead_stages" WHERE "company_id" = company."id") THEN
      INSERT INTO "lead_stages" (
        "company_id", "name", "kind", "sort_order", "created_by", "updated_by"
      )
      SELECT company."id", s."name", s."kind", s."sort_order", actor, actor
      FROM (VALUES
        ('New', 'OPEN', 1),
        ('Contacted', 'OPEN', 2),
        ('Qualified', 'OPEN', 3),
        ('Proposal', 'OPEN', 4),
        ('Negotiation', 'OPEN', 5),
        ('Won', 'WON', 6),
        ('Lost', 'LOST', 7)
      ) AS s("name", "kind", "sort_order");
    END IF;

    SELECT "id" INTO s_won FROM "lead_stages"
    WHERE "company_id" = company."id" AND "kind" = 'WON';
    SELECT "id" INTO s_lost FROM "lead_stages"
    WHERE "company_id" = company."id" AND "kind" = 'LOST';
    SELECT "id" INTO s_first FROM "lead_stages"
    WHERE "company_id" = company."id" AND "kind" = 'OPEN'
    ORDER BY "is_active" DESC, "sort_order", "id"
    LIMIT 1;
    -- An OPEN stage by its default name; the first OPEN stage when the company renamed it.
    SELECT coalesce((SELECT "id" FROM "lead_stages" WHERE "company_id" = company."id"
      AND "kind" = 'OPEN' AND lower("name") = 'new' LIMIT 1), s_first) INTO s_new;
    SELECT coalesce((SELECT "id" FROM "lead_stages" WHERE "company_id" = company."id"
      AND "kind" = 'OPEN' AND lower("name") = 'contacted' LIMIT 1), s_first) INTO s_contacted;
    SELECT coalesce((SELECT "id" FROM "lead_stages" WHERE "company_id" = company."id"
      AND "kind" = 'OPEN' AND lower("name") = 'qualified' LIMIT 1), s_first) INTO s_qualified;
    SELECT coalesce((SELECT "id" FROM "lead_stages" WHERE "company_id" = company."id"
      AND "kind" = 'OPEN' AND lower("name") = 'proposal' LIMIT 1), s_first) INTO s_proposal;
    SELECT coalesce((SELECT "id" FROM "lead_stages" WHERE "company_id" = company."id"
      AND "kind" = 'OPEN' AND lower("name") = 'negotiation' LIMIT 1), s_first) INTO s_negotiation;

    -- b. leads: stage from status, customer from the conversion, closed_at for Won / Lost
    UPDATE "leads" l
    SET "stage_id" = CASE l."status"
          WHEN 'CONTACTED' THEN s_contacted
          WHEN 'QUALIFIED' THEN s_qualified
          WHEN 'LOST' THEN s_lost
          WHEN 'CONVERTED' THEN s_won
          ELSE s_new
        END,
        "customer_id" = l."converted_customer_id",
        "closed_at" = CASE WHEN l."status" IN ('LOST', 'CONVERTED') THEN l."updated_at" END
    WHERE l."company_id" = company."id" AND l."stage_id" IS NULL;

    -- c. opportunities → leads: the mapping first (merged into the only lead, or a new lead id)
    INSERT INTO "_opportunity_lead" ("opportunity_id", "lead_id", "merged")
    SELECT o."id",
      CASE WHEN o."lead_id" IS NOT NULL AND n."total" = 1 THEN o."lead_id" ELSE gen_random_uuid() END,
      o."lead_id" IS NOT NULL AND n."total" = 1
    FROM "opportunities" o
    LEFT JOIN (
      SELECT "lead_id", count(*) AS "total" FROM "opportunities"
      WHERE "company_id" = company."id" AND "lead_id" IS NOT NULL
      GROUP BY "lead_id"
    ) n ON n."lead_id" = o."lead_id"
    WHERE o."company_id" = company."id";

    -- c1. merge: the lead's only opportunity
    UPDATE "leads" l
    SET "title" = o."title",
        "expected_value" = o."expected_value",
        "expected_close_date" = o."expected_close_date",
        "stage_id" = CASE
          WHEN o."stage" = 'WON' THEN s_won
          WHEN o."stage" = 'LOST' THEN s_lost
          WHEN l."stage_id" IN (s_won, s_lost) THEN l."stage_id"
          WHEN o."stage" = 'PROPOSAL' THEN s_proposal
          WHEN o."stage" = 'NEGOTIATION' THEN s_negotiation
          ELSE s_new
        END,
        "closed_at" = CASE
          WHEN o."stage" IN ('WON', 'LOST') THEN coalesce(o."closed_at", o."updated_at")
          WHEN l."stage_id" IN (s_won, s_lost) THEN l."closed_at"
        END,
        "assigned_to" = coalesce(l."assigned_to", o."owner_id"),
        "notes" = CASE
          WHEN btrim(coalesce(o."notes", '')) = '' THEN l."notes"
          WHEN btrim(coalesce(l."notes", '')) = '' THEN o."notes"
          ELSE l."notes" || E'\n\n' || o."notes"
        END,
        "updated_at" = greatest(l."updated_at", o."updated_at"),
        "updated_by" = CASE WHEN o."updated_at" > l."updated_at" THEN o."updated_by"
          ELSE l."updated_by" END
    FROM "opportunities" o
    JOIN "_opportunity_lead" m ON m."opportunity_id" = o."id" AND m."merged"
    WHERE o."company_id" = company."id"
      AND l."company_id" = company."id"
      AND l."id" = o."lead_id";

    -- c2. every other opportunity becomes a new lead (a lead's second deal, or a customer's deal)
    INSERT INTO "leads" (
      "id", "company_id", "created_at", "updated_at", "created_by", "updated_by",
      "person_name", "company_name", "mobile", "email", "source", "status", "assigned_to",
      "notes", "title", "stage_id", "customer_id", "expected_value", "expected_close_date",
      "closed_at"
    )
    SELECT m."lead_id", o."company_id", o."created_at", o."updated_at", o."created_by",
      o."updated_by",
      coalesce(src."person_name", left(coalesce(p."name", cu."name"), 100)),
      CASE WHEN src."id" IS NOT NULL THEN src."company_name" ELSE cu."name" END,
      CASE WHEN src."id" IS NOT NULL THEN src."mobile" ELSE cu."mobile" END,
      CASE WHEN src."id" IS NOT NULL THEN src."email" ELSE cu."email" END,
      coalesce(src."source", 'OTHER'),
      'NEW',
      o."owner_id",
      o."notes",
      o."title",
      CASE o."stage"
        WHEN 'PROPOSAL' THEN s_proposal
        WHEN 'NEGOTIATION' THEN s_negotiation
        WHEN 'WON' THEN s_won
        WHEN 'LOST' THEN s_lost
        ELSE s_new
      END,
      coalesce(o."customer_id", src."customer_id"),
      o."expected_value",
      o."expected_close_date",
      CASE WHEN o."stage" IN ('WON', 'LOST') THEN coalesce(o."closed_at", o."updated_at") END
    FROM "opportunities" o
    JOIN "_opportunity_lead" m ON m."opportunity_id" = o."id" AND NOT m."merged"
    LEFT JOIN "leads" src ON src."id" = o."lead_id" AND src."company_id" = company."id"
    LEFT JOIN "customers" cu ON cu."id" = o."customer_id" AND cu."company_id" = company."id"
    LEFT JOIN LATERAL (
      SELECT c."name" FROM "contacts" c
      WHERE c."company_id" = company."id" AND c."customer_id" = o."customer_id"
        AND c."is_primary" AND c."is_active"
      LIMIT 1
    ) p ON true
    WHERE o."company_id" = company."id";

    -- d. quotations link the lead instead of the opportunity
    UPDATE "quotations" q
    SET "lead_id" = m."lead_id"
    FROM "_opportunity_lead" m
    WHERE q."company_id" = company."id"
      AND q."opportunity_id" = m."opportunity_id"
      AND q."lead_id" IS NULL;

    -- e. role permissions: the Opportunities screen's rights move to the Leads screen
    INSERT INTO "role_permissions" ("role_id", "permission")
    SELECT rp."role_id", 'crm.lead.' || substr(rp."permission", length('crm.opportunity.') + 1)
    FROM "role_permissions" rp
    JOIN "roles" r ON r."id" = rp."role_id"
    WHERE r."company_id" = company."id"
      AND rp."permission" IN (
        'crm.opportunity.view', 'crm.opportunity.create', 'crm.opportunity.edit',
        'crm.opportunity.export'
      )
    ON CONFLICT DO NOTHING;

    DELETE FROM "role_permissions" rp
    USING "roles" r
    WHERE r."id" = rp."role_id"
      AND r."company_id" = company."id"
      AND rp."permission" LIKE 'crm.opportunity.%';
  END LOOP;
  PERFORM set_config('app.company_id', '', true);
END
$$;
