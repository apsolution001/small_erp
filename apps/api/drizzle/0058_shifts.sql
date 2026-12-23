CREATE TABLE "shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"name" text NOT NULL,
	"start_time" text,
	"end_time" text,
	CONSTRAINT "shifts_times_ck" CHECK ("shifts"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "shifts"."end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
ALTER TABLE "production_entries" ADD COLUMN "shift_id" uuid;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shifts_company_id_idx" ON "shifts" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_company_name_uq" ON "shifts" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "shifts_name_trgm_idx" ON "shifts" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "production_entries_shift_id_idx" ON "production_entries" USING btree ("shift_id");