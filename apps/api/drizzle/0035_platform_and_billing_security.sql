-- Custom migration (hand-written by design: drizzle-kit has no DSL for grants, RLS, triggers or
-- data backfills). Platform (Cipherverse master admin) + subscription billing, owner decision
-- 2026-12-15. Tables come from 0034.
--
-- 1. Platform tables belong to no company: the tenant role gets NO privileges on them, so a
--    company request (always run as small_erp_app inside withTenant) can never read a platform
--    user, session, audit row or the SUB counter. Platform code runs on the API's own connection.
--    (0003's ALTER DEFAULT PRIVILEGES granted them automatically; take them back.)
REVOKE ALL ON "platform_users" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "platform_sessions" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "platform_audit_log" FROM small_erp_app;
--> statement-breakpoint
REVOKE ALL ON "platform_document_series" FROM small_erp_app;
--> statement-breakpoint
-- 2. Billing tables: an organization may READ its own subscription and payments (Settings →
--    Subscription), never write them. Grants make writes impossible for the tenant role; the RLS
--    policy limits reads to the current company.
--    RLS is ENABLED but deliberately NOT FORCED: FORCE only subjects the table owner, and the owner
--    connection is exactly what platform code uses to read every company's subscription. The tenant
--    role is never the owner, so the policy always applies to it.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "company_subscriptions" FROM small_erp_app;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "subscription_payments" FROM small_erp_app;
--> statement-breakpoint
ALTER TABLE "company_subscriptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "company_subscriptions_tenant_read" ON "company_subscriptions" FOR SELECT
  TO small_erp_app
  USING ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "subscription_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "subscription_payments_tenant_read" ON "subscription_payments" FOR SELECT
  TO small_erp_app
  USING ("company_id" = app_current_company());
--> statement-breakpoint
-- 3. The platform audit trail is write-only for everyone, the owner and superusers included
--    (same rule as audit_log in 0003).
CREATE OR REPLACE FUNCTION platform_audit_log_reject_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'platform_audit_log is write-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "platform_audit_log_no_update_delete"
  BEFORE UPDATE OR DELETE ON "platform_audit_log"
  FOR EACH ROW EXECUTE FUNCTION platform_audit_log_reject_change();
--> statement-breakpoint
CREATE TRIGGER "platform_audit_log_no_truncate"
  BEFORE TRUNCATE ON "platform_audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION platform_audit_log_reject_change();
--> statement-breakpoint
-- 4. Subscription payments are cancel-only (never edited or deleted, the same rule as ERP
--    documents). The one allowed UPDATE is POSTED → CANCELLED, touching only the cancel columns
--    and updated_at; every other column must stay as it was. Compared as JSON minus those keys,
--    so a column added later is protected without changing this function.
CREATE OR REPLACE FUNCTION subscription_payments_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  cancel_keys text[] := ARRAY['status', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'updated_at'];
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'subscription_payments are never deleted: cancel the payment instead'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."status" <> 'POSTED' OR NEW."status" <> 'CANCELLED'
     OR (to_jsonb(NEW) - cancel_keys) IS DISTINCT FROM (to_jsonb(OLD) - cancel_keys) THEN
    RAISE EXCEPTION 'subscription_payments are never edited: only POSTED → CANCELLED is allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "subscription_payments_cancel_only"
  BEFORE UPDATE OR DELETE ON "subscription_payments"
  FOR EACH ROW EXECUTE FUNCTION subscription_payments_guard();
--> statement-breakpoint
CREATE TRIGGER "subscription_payments_no_truncate"
  BEFORE TRUNCATE ON "subscription_payments"
  FOR EACH STATEMENT EXECUTE FUNCTION subscription_payments_guard();
--> statement-breakpoint
-- 5. Every existing company gets its subscription row: a 14-day trial with 1 seat counted from
--    the day it signed up (India date), the same rule sign-up applies to new companies
--    (TRIAL_DAYS in packages/shared billing). Day 1 is the sign-up day, so the last trial day is
--    sign-up + 13.
INSERT INTO "company_subscriptions" ("company_id", "trial_ends_on", "seats")
SELECT c."id", (c."created_at" AT TIME ZONE 'Asia/Kolkata')::date + 13, 1
FROM "companies" c
ON CONFLICT ("company_id") DO NOTHING;
