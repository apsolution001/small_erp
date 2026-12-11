CREATE TABLE "production_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text,
	"document_date" date NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"posted_at" timestamp with time zone,
	"posted_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"shift" text,
	"rm_warehouse_id" uuid NOT NULL,
	"fg_warehouse_id" uuid NOT NULL,
	CONSTRAINT "production_entries_status_ck" CHECK ("production_entries"."status" in ('DRAFT', 'POSTED', 'CANCELLED'))
);
--> statement-breakpoint
CREATE TABLE "production_entry_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"qty" numeric(15, 3) NOT NULL,
	CONSTRAINT "production_entry_lines_qty_ck" CHECK ("production_entry_lines"."qty" > 0),
	CONSTRAINT "production_entry_lines_kind_ck" CHECK ("production_entry_lines"."kind" in ('FG', 'RM', 'SCRAP'))
);
--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_posted_by_user_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_rm_warehouse_id_warehouses_id_fk" FOREIGN KEY ("rm_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_fg_warehouse_id_warehouses_id_fk" FOREIGN KEY ("fg_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entry_lines" ADD CONSTRAINT "production_entry_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entry_lines" ADD CONSTRAINT "production_entry_lines_document_id_production_entries_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."production_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entry_lines" ADD CONSTRAINT "production_entry_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "production_entries_company_number_uq" ON "production_entries" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "production_entries_company_date_idx" ON "production_entries" USING btree ("company_id","document_date");--> statement-breakpoint
CREATE UNIQUE INDEX "production_entry_lines_doc_kind_line_uq" ON "production_entry_lines" USING btree ("document_id","kind","line_no");--> statement-breakpoint
CREATE INDEX "production_entry_lines_company_item_idx" ON "production_entry_lines" USING btree ("company_id","item_id");