ALTER TABLE "user" ADD COLUMN "last_seen_at" timestamp with time zone;
--> statement-breakpoint
-- Fill it from what is known: each user's latest login and open session. The migration role may read
-- the auth rows of audit_log (policy of 0039), so the literal `auth.%` filter stays.
UPDATE "user" u SET "last_seen_at" = greatest(
  (SELECT max(a."created_at") FROM "audit_log" a WHERE a."user_id" = u."id" AND a."action" LIKE 'auth.%' AND a."action" IN ('auth.login.success', 'auth.signup')),
  (SELECT max(s."last_seen_at") FROM "session" s WHERE s."user_id" = u."id")
);
