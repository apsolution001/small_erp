CREATE TABLE "bins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "bins_id_warehouse_uq" UNIQUE("id","warehouse_id")
);
--> statement-breakpoint
ALTER TABLE "stock_transfers" DROP CONSTRAINT "stock_transfers_warehouses_differ_ck";--> statement-breakpoint
ALTER TABLE "stock_balances" DROP CONSTRAINT "stock_balances_company_id_item_id_warehouse_id_pk";--> statement-breakpoint
ALTER TABLE "warehouses" ADD COLUMN "uses_bins" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_balances" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "opening_stock_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_adjustment_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD COLUMN "from_bin_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD COLUMN "to_bin_id" uuid;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "production_entry_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "bins" ADD CONSTRAINT "bins_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bins" ADD CONSTRAINT "bins_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bins" ADD CONSTRAINT "bins_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bins" ADD CONSTRAINT "bins_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bins_company_id_idx" ON "bins" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "bins_warehouse_id_idx" ON "bins" USING btree ("warehouse_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bins_company_warehouse_code_uq" ON "bins" USING btree ("company_id","warehouse_id",lower("code"));--> statement-breakpoint
CREATE INDEX "bins_code_trgm_idx" ON "bins" USING gin ("code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "bins_name_trgm_idx" ON "bins" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_bin_warehouse_fk" FOREIGN KEY ("bin_id","warehouse_id") REFERENCES "public"."bins"("id","warehouse_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_bin_warehouse_fk" FOREIGN KEY ("bin_id","warehouse_id") REFERENCES "public"."bins"("id","warehouse_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_stock_lines" ADD CONSTRAINT "opening_stock_lines_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustment_lines" ADD CONSTRAINT "stock_adjustment_lines_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_from_bin_id_bins_id_fk" FOREIGN KEY ("from_bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_to_bin_id_bins_id_fk" FOREIGN KEY ("to_bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_entry_lines" ADD CONSTRAINT "production_entry_lines_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD CONSTRAINT "delivery_challan_lines_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_balances_bin_idx" ON "stock_balances" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX "stock_ledger_bin_idx" ON "stock_ledger" USING btree ("bin_id");--> statement-breakpoint
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_key_uq" UNIQUE NULLS NOT DISTINCT("company_id","item_id","warehouse_id","bin_id");--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_bins_differ_ck" CHECK ("stock_transfer_lines"."from_bin_id" is null or "stock_transfer_lines"."to_bin_id" is null or "stock_transfer_lines"."from_bin_id" <> "stock_transfer_lines"."to_bin_id");