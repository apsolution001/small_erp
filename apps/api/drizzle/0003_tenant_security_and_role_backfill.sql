-- Custom migration (hand-written by design: drizzle-kit has no DSL for FORCE RLS, triggers,
-- grants or data backfills). Every statement is idempotent-safe for a fresh database.
--
-- 1. Backfill roles (owner decision 2026-12-09): every existing company gets Admin, Manager and
--    Staff, and every existing user becomes Admin (each of them created their own company).
--    Runs BEFORE row-level security is switched on, so it works for any migrating user.
--    The permission lists are a snapshot of DEFAULT_ROLES (packages/shared core/permissions.ts)
--    on 2026-12-09; new companies get the live list from the API at sign-up.
INSERT INTO "roles" ("company_id", "name", "is_admin", "is_default")
SELECT c."id", r."name", r."is_admin", true
FROM "companies" c
CROSS JOIN (VALUES ('Admin', true), ('Manager', false), ('Staff', false)) AS r("name", "is_admin")
WHERE NOT EXISTS (SELECT 1 FROM "roles" x WHERE x."company_id" = c."id");
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN unnest(ARRAY[
  'masters.company.view','masters.company.edit',
  'masters.customer.view','masters.customer.create','masters.customer.edit','masters.customer.deactivate','masters.customer.export','masters.customer.import',
  'masters.supplier.view','masters.supplier.create','masters.supplier.edit','masters.supplier.deactivate','masters.supplier.export','masters.supplier.import',
  'masters.item.view','masters.item.create','masters.item.edit','masters.item.deactivate','masters.item.export','masters.item.import',
  'masters.uom.view','masters.uom.create','masters.uom.edit','masters.uom.deactivate','masters.uom.export','masters.uom.import',
  'masters.warehouse.view','masters.warehouse.create','masters.warehouse.edit','masters.warehouse.deactivate','masters.warehouse.export','masters.warehouse.import',
  'masters.paymentTerm.view','masters.paymentTerm.create','masters.paymentTerm.edit','masters.paymentTerm.deactivate','masters.paymentTerm.export','masters.paymentTerm.import'
]) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN unnest(ARRAY[
  'masters.company.view',
  'masters.customer.view','masters.customer.create',
  'masters.supplier.view','masters.supplier.create',
  'masters.item.view','masters.item.create',
  'masters.uom.view','masters.uom.create',
  'masters.warehouse.view','masters.warehouse.create',
  'masters.paymentTerm.view','masters.paymentTerm.create'
]) AS p("permission")
WHERE r."name" = 'Staff' AND r."is_default"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "user" u
SET "role_id" = r."id"
FROM "roles" r
WHERE r."company_id" = u."company_id" AND r."is_admin" AND u."role_id" IS NULL;
--> statement-breakpoint
-- 2. The tenant of the current transaction, set by core/tenant/with-tenant.ts with
--    set_config('app.company_id', <session company>, true). Unset or empty → NULL → no rows.
CREATE OR REPLACE FUNCTION app_current_company() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.company_id', true), '')::uuid $$;
--> statement-breakpoint
-- 3. Privileges of the tenant role: data access only, never DDL. Tables created by later
--    migrations get the same grants by default; the audit trail is INSERT + SELECT only.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO small_erp_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO small_erp_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_log" FROM small_erp_app;
--> statement-breakpoint
-- 4. Row-Level Security on every company table. FORCE makes the table owner subject too.
--    `companies` and the Better Auth tables are the global exceptions (multi-tenant-rules skill).
ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "roles_tenant_isolation" ON "roles"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "role_permissions_tenant_isolation" ON "role_permissions"
  USING (EXISTS (
    SELECT 1 FROM "roles" r
    WHERE r."id" = "role_permissions"."role_id" AND r."company_id" = app_current_company()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "roles" r
    WHERE r."id" = "role_permissions"."role_id" AND r."company_id" = app_current_company()
  ));
--> statement-breakpoint
ALTER TABLE "uoms" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "uoms" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "uoms_tenant_isolation" ON "uoms"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "audit_log" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A company reads only its own rows. Anonymous events (company NULL) are written only while no
-- tenant is set, so one company can never write into another's trail or into the anonymous one.
CREATE POLICY "audit_log_tenant_read" ON "audit_log" FOR SELECT
  USING ("company_id" = app_current_company());
--> statement-breakpoint
CREATE POLICY "audit_log_tenant_insert" ON "audit_log" FOR INSERT
  WITH CHECK ("company_id" IS NOT DISTINCT FROM app_current_company());
--> statement-breakpoint
-- 5. The audit trail is write-only for everyone, the owner and superusers included.
CREATE OR REPLACE FUNCTION audit_log_reject_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is write-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_update_delete"
  BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION audit_log_reject_change();
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_truncate"
  BEFORE TRUNCATE ON "audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_reject_change();
