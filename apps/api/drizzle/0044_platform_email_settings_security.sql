-- Custom migration (hand-written by design: drizzle-kit has no DSL for grants).
-- Platform email settings (F1, owner 2026-12-16) belong to no company: the tenant role gets NO
-- privileges (0003's ALTER DEFAULT PRIVILEGES granted them automatically; take them back, like
-- 0035). The row is meant to be edited; every edit is audited in the write-only platform_audit_log.
REVOKE ALL ON "platform_email_settings" FROM small_erp_app;
