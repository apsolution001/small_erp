ALTER TABLE "items" ADD COLUMN "second_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "second_uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD COLUMN "entered_qty" numeric(15, 3);--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD COLUMN "entered_uom_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD COLUMN "uom_factor" numeric(15, 3);--> statement-breakpoint
-- Data: every saved purchase and sales line was entered in its item's main unit, so its entered
-- quantity is its quantity and its factor is 1; nothing changes for it. The columns become NOT NULL
-- (and the checks below are added) only after that. FORCE RLS: one pass per company, with
-- app.company_id set (local to this transaction).
DO $$
DECLARE
  company record;
BEGIN
  FOR company IN SELECT "id" FROM "companies" LOOP
    PERFORM set_config('app.company_id', company."id"::text, true);
    UPDATE "goods_receipt_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "purchase_bill_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "purchase_order_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "purchase_return_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "delivery_challan_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "quotation_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "sales_invoice_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "sales_order_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
    UPDATE "sales_return_lines" AS line
    SET "entered_qty" = line."qty", "entered_uom_id" = item."uom_id", "uom_factor" = 1
    FROM "items" AS item
    WHERE line."company_id" = company."id" AND item."id" = line."item_id" AND item."company_id" = company."id";
  END LOOP;
  PERFORM set_config('app.company_id', '', true);
END $$;
--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ALTER COLUMN "entered_qty" SET NOT NULL, ALTER COLUMN "entered_uom_id" SET NOT NULL, ALTER COLUMN "uom_factor" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_second_uom_id_uoms_id_fk" FOREIGN KEY ("second_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" ADD CONSTRAINT "purchase_bill_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD CONSTRAINT "delivery_challan_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" ADD CONSTRAINT "sales_invoice_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_entered_uom_id_uoms_id_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "public"."uoms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "items_second_uom_id_idx" ON "items" USING btree ("second_uom_id");--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_second_uom_ck" CHECK (("items"."second_uom_id" is null and "items"."second_uom_factor" is null) or ("items"."second_uom_id" is not null and "items"."second_uom_factor" is not null and "items"."second_uom_factor" > 0 and "items"."second_uom_id" <> "items"."uom_id"));--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_unit_ck" CHECK ("goods_receipt_lines"."entered_qty" > 0 and "goods_receipt_lines"."uom_factor" > 0 and "goods_receipt_lines"."qty" = "goods_receipt_lines"."entered_qty" * "goods_receipt_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" ADD CONSTRAINT "purchase_bill_lines_unit_ck" CHECK ("purchase_bill_lines"."entered_qty" > 0 and "purchase_bill_lines"."uom_factor" > 0 and "purchase_bill_lines"."qty" = "purchase_bill_lines"."entered_qty" * "purchase_bill_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_unit_ck" CHECK ("purchase_order_lines"."entered_qty" > 0 and "purchase_order_lines"."uom_factor" > 0 and "purchase_order_lines"."qty" = "purchase_order_lines"."entered_qty" * "purchase_order_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_unit_ck" CHECK ("purchase_return_lines"."entered_qty" > 0 and "purchase_return_lines"."uom_factor" > 0 and "purchase_return_lines"."qty" = "purchase_return_lines"."entered_qty" * "purchase_return_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD CONSTRAINT "delivery_challan_lines_unit_ck" CHECK ("delivery_challan_lines"."entered_qty" > 0 and "delivery_challan_lines"."uom_factor" > 0 and "delivery_challan_lines"."qty" = "delivery_challan_lines"."entered_qty" * "delivery_challan_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_unit_ck" CHECK ("quotation_lines"."entered_qty" > 0 and "quotation_lines"."uom_factor" > 0 and "quotation_lines"."qty" = "quotation_lines"."entered_qty" * "quotation_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" ADD CONSTRAINT "sales_invoice_lines_unit_ck" CHECK ("sales_invoice_lines"."entered_qty" > 0 and "sales_invoice_lines"."uom_factor" > 0 and "sales_invoice_lines"."qty" = "sales_invoice_lines"."entered_qty" * "sales_invoice_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_unit_ck" CHECK ("sales_order_lines"."entered_qty" > 0 and "sales_order_lines"."uom_factor" > 0 and "sales_order_lines"."qty" = "sales_order_lines"."entered_qty" * "sales_order_lines"."uom_factor");--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_unit_ck" CHECK ("sales_return_lines"."entered_qty" > 0 and "sales_return_lines"."uom_factor" > 0 and "sales_return_lines"."qty" = "sales_return_lines"."entered_qty" * "sales_return_lines"."uom_factor");
