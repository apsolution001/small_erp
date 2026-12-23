CREATE TABLE "production_template_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" uuid NOT NULL,
	CONSTRAINT "production_template_lines_kind_ck" CHECK ("production_template_lines"."kind" in ('FG', 'RM', 'SCRAP'))
);
--> statement-breakpoint
CREATE TABLE "production_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"rm_warehouse_id" uuid,
	"fg_warehouse_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "production_template_lines" ADD CONSTRAINT "production_template_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_template_lines" ADD CONSTRAINT "production_template_lines_template_id_production_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."production_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_template_lines" ADD CONSTRAINT "production_template_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_templates" ADD CONSTRAINT "production_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_templates" ADD CONSTRAINT "production_templates_rm_warehouse_id_warehouses_id_fk" FOREIGN KEY ("rm_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_templates" ADD CONSTRAINT "production_templates_fg_warehouse_id_warehouses_id_fk" FOREIGN KEY ("fg_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_templates" ADD CONSTRAINT "production_templates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "production_template_lines_template_kind_item_uq" ON "production_template_lines" USING btree ("template_id","kind","item_id");--> statement-breakpoint
CREATE INDEX "production_template_lines_company_id_idx" ON "production_template_lines" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "production_templates_company_name_uq" ON "production_templates" USING btree ("company_id",lower("name"));