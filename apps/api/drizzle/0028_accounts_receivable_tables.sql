CREATE TABLE "receipt_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"target_type" text NOT NULL,
	"sales_invoice_id" uuid,
	"amount" numeric(15, 2) NOT NULL,
	CONSTRAINT "receipt_allocations_target_ck" CHECK ("receipt_allocations"."target_type" in ('INVOICE', 'OPENING')),
	CONSTRAINT "receipt_allocations_invoice_ck" CHECK (("receipt_allocations"."target_type" = 'INVOICE') = ("receipt_allocations"."sales_invoice_id" is not null)),
	CONSTRAINT "receipt_allocations_amount_ck" CHECK ("receipt_allocations"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "receipts" (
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
	"customer_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"reference_no" text,
	"reference_date" date,
	"amount" numeric(15, 2) NOT NULL,
	"tds_amount" numeric(15, 2) DEFAULT '0' NOT NULL,
	"allocated_total" numeric(15, 2) DEFAULT '0' NOT NULL,
	"on_account_amount" numeric(15, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "receipts_status_ck" CHECK ("receipts"."status" in ('DRAFT', 'POSTED', 'CANCELLED')),
	CONSTRAINT "receipts_mode_ck" CHECK ("receipts"."mode" in ('CASH', 'BANK', 'UPI', 'CHEQUE')),
	CONSTRAINT "receipts_amounts_ck" CHECK ("receipts"."amount" > 0 and "receipts"."tds_amount" >= 0 and "receipts"."allocated_total" >= 0 and "receipts"."on_account_amount" >= 0 and "receipts"."on_account_amount" = "receipts"."amount" + "receipts"."tds_amount" - "receipts"."allocated_total")
);
--> statement-breakpoint
ALTER TABLE "sales_invoices" ADD COLUMN "paid_amount" numeric(15, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_sales_invoice_id_sales_invoices_id_fk" FOREIGN KEY ("sales_invoice_id") REFERENCES "public"."sales_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_posted_by_user_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "receipt_allocations_company_idx" ON "receipt_allocations" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "receipt_allocations_invoice_idx" ON "receipt_allocations" USING btree ("company_id","sales_invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_allocations_receipt_invoice_uq" ON "receipt_allocations" USING btree ("receipt_id","sales_invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_allocations_receipt_opening_uq" ON "receipt_allocations" USING btree ("receipt_id") WHERE "receipt_allocations"."target_type" = 'OPENING';--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_company_number_uq" ON "receipts" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "receipts_company_date_idx" ON "receipts" USING btree ("company_id","document_date");--> statement-breakpoint
CREATE INDEX "receipts_customer_idx" ON "receipts" USING btree ("company_id","customer_id");--> statement-breakpoint
CREATE INDEX "receipts_number_trgm_idx" ON "receipts" USING gin ("number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "receipts_reference_trgm_idx" ON "receipts" USING gin ("reference_no" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_paid_amount_ck" CHECK ("sales_invoices"."paid_amount" >= 0 and "sales_invoices"."paid_amount" <= "sales_invoices"."grand_total");