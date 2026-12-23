ALTER TABLE "production_entries" DROP CONSTRAINT "production_entries_rm_warehouse_id_warehouses_id_fk";
--> statement-breakpoint
ALTER TABLE "production_entries" DROP CONSTRAINT "production_entries_fg_warehouse_id_warehouses_id_fk";
--> statement-breakpoint
ALTER TABLE "production_entry_lines" ALTER COLUMN "warehouse_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "production_entries" DROP COLUMN "rm_warehouse_id";--> statement-breakpoint
ALTER TABLE "production_entries" DROP COLUMN "fg_warehouse_id";