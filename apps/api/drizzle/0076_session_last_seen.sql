ALTER TABLE "session" ADD COLUMN "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
-- Sessions from before this column: without this, every one would look online after the migration.
UPDATE "session" SET "last_seen_at" = "updated_at";
