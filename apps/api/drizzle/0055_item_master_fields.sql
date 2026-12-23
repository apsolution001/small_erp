ALTER TABLE "items" DROP CONSTRAINT "items_gst_rate_ck";--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "tax_type" text DEFAULT 'TAXABLE' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "default_supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "min_order_qty" numeric(15, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "default_warehouse_id" uuid;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "brand" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "part_number" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "barcode" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "photo_file_name" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "photo_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_default_supplier_id_suppliers_id_fk" FOREIGN KEY ("default_supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_default_warehouse_id_warehouses_id_fk" FOREIGN KEY ("default_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "items_brand_trgm_idx" ON "items" USING gin ("brand" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "items_part_number_trgm_idx" ON "items" USING gin ("part_number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "items_barcode_trgm_idx" ON "items" USING gin ("barcode" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "items_default_supplier_idx" ON "items" USING btree ("default_supplier_id");--> statement-breakpoint
CREATE INDEX "items_default_warehouse_idx" ON "items" USING btree ("default_warehouse_id");--> statement-breakpoint
CREATE UNIQUE INDEX "items_company_barcode_uq" ON "items" USING btree ("company_id",lower("barcode")) WHERE "items"."barcode" is not null;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_tax_type_ck" CHECK ("items"."tax_type" in ('TAXABLE', 'NIL_RATED', 'EXEMPT', 'NON_GST'));--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_tax_type_rate_ck" CHECK ("items"."tax_type" = 'TAXABLE' or "items"."gst_rate" = 0);--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_min_order_qty_ck" CHECK ("items"."min_order_qty" >= 0);--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_gst_rate_ck" CHECK ("items"."gst_rate" in (0, 5, 12, 18, 28, 40));