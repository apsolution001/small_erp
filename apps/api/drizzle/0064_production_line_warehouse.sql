ALTER TABLE "production_templates" DROP CONSTRAINT "production_templates_rm_warehouse_id_warehouses_id_fk";
--> statement-breakpoint
ALTER TABLE "production_templates" DROP CONSTRAINT "production_templates_fg_warehouse_id_warehouses_id_fk";
--> statement-breakpoint
DROP INDEX "production_template_lines_template_kind_item_uq";--> statement-breakpoint
ALTER TABLE "production_entry_lines" ADD COLUMN "warehouse_id" uuid;--> statement-breakpoint
ALTER TABLE "production_template_lines" ADD COLUMN "warehouse_id" uuid;--> statement-breakpoint
ALTER TABLE "production_entry_lines" ADD CONSTRAINT "production_entry_lines_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_template_lines" ADD CONSTRAINT "production_template_lines_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "production_template_lines_template_kind_line_uq" ON "production_template_lines" USING btree ("template_id","kind","line_no");--> statement-breakpoint
ALTER TABLE "production_templates" DROP COLUMN "rm_warehouse_id";--> statement-breakpoint
ALTER TABLE "production_templates" DROP COLUMN "fg_warehouse_id";