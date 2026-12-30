-- Custom migration (hand-written by design: drizzle-kit has no DSL for grants or RLS).
-- Forgotten password (owner 2026-12-30). The table comes from 0070. It is used before login and
-- holds no company data, so the tenant role gets no privileges at all (as signup_requests, 0069).
REVOKE ALL ON "password_reset_requests" FROM small_erp_app;
