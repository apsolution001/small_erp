-- Custom migration (hand-written by design: drizzle-kit has no DSL for extensions or roles).
--
-- 1. pg_trgm: trigram GIN indexes make ILIKE '%text%' list search fast on every searched column.
-- 2. small_erp_app: the role every tenant transaction switches to (`set_config('role', ...)` in
--    core/tenant/with-tenant.ts). It is NOLOGIN, not a superuser and has no BYPASSRLS, so the
--    Row-Level Security policies always apply to it, even when the API connects as a superuser
--    or as the table owner (both of which skip RLS). Roles are cluster-wide: the dev and test
--    databases on one server share it, hence the "already exists" guard.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
DO $$
BEGIN
  CREATE ROLE small_erp_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;
--> statement-breakpoint
-- The connecting user must be a member to `SET ROLE small_erp_app` (a superuser always may).
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'small_erp_app', 'MEMBER') THEN
    EXECUTE format('GRANT small_erp_app TO %I', current_user);
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO small_erp_app;
