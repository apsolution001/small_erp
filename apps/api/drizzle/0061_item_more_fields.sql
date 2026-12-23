ALTER TABLE "items" ADD COLUMN "is_purchase" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "max_stock_level" numeric(15, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "lead_time_days" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "size" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "material_grade" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "weight_per_unit" numeric(15, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_max_stock_level_ck" CHECK ("items"."max_stock_level" = 0 or ("items"."max_stock_level" > 0 and "items"."max_stock_level" >= "items"."reorder_level"));--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_weight_per_unit_ck" CHECK ("items"."weight_per_unit" >= 0);--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_lead_time_days_ck" CHECK ("items"."lead_time_days" between 0 and 365);