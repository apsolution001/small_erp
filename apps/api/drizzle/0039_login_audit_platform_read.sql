-- Custom migration (hand-written by design: drizzle-kit has no DSL for row-level security).
-- Master admin login audit (owner 2026-12-16): the API's own connection (platform code) may read
-- ONLY auth events of audit_log, across all organizations, including anonymous ones. The tenant
-- role small_erp_app is not in this policy, so organization requests are unchanged.
--
-- Why CURRENT_USER: migrations run on the same DATABASE_URL as the API (src/db/migrate.ts; the
-- production `migrate` service shares the API's environment; tests migrate and serve on one
-- pool), so the role running this file is the role the API connects as. PostgreSQL stores the
-- role itself (by OID), not the word CURRENT_USER.
--
-- Who it affects: audit_log is FORCE ROW LEVEL SECURITY (0003), so a non-superuser owner sees
-- no row unless a policy allows it. A superuser (the default Docker setup) skips RLS anyway; the
-- policy then changes nothing. 0001 makes the API role a member of small_erp_app, never the
-- other way round (GRANT small_erp_app TO <api role>), so the tenant role never matches this
-- policy and keeps only "audit_log_tenant_read".
--
-- Platform code still filters `action LIKE 'auth.%'` itself (modules/platform/login-audit/); the
-- policy is the second safety net, not the only one.
CREATE POLICY "audit_log_platform_auth_read" ON "audit_log" FOR SELECT TO CURRENT_USER
  USING ("action" LIKE 'auth.%');
