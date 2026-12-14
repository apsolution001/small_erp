CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"target_type" text NOT NULL,
	"purchase_bill_id" uuid,
	"amount" numeric(15, 2) NOT NULL,
	CONSTRAINT "payment_allocations_target_ck" CHECK ("payment_allocations"."target_type" in ('BILL', 'OPENING')),
	CONSTRAINT "payment_allocations_bill_ck" CHECK (("payment_allocations"."target_type" = 'BILL') = ("payment_allocations"."purchase_bill_id" is not null)),
	CONSTRAINT "payment_allocations_amount_ck" CHECK ("payment_allocations"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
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
	"supplier_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"reference_no" text,
	"reference_date" date,
	"amount" numeric(15, 2) NOT NULL,
	"tds_amount" numeric(15, 2) DEFAULT '0' NOT NULL,
	"allocated_total" numeric(15, 2) DEFAULT '0' NOT NULL,
	"on_account_amount" numeric(15, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "payments_status_ck" CHECK ("payments"."status" in ('DRAFT', 'POSTED', 'CANCELLED')),
	CONSTRAINT "payments_mode_ck" CHECK ("payments"."mode" in ('CASH', 'BANK', 'UPI', 'CHEQUE')),
	CONSTRAINT "payments_amounts_ck" CHECK ("payments"."amount" > 0 and "payments"."tds_amount" >= 0 and "payments"."allocated_total" >= 0 and "payments"."on_account_amount" >= 0 and "payments"."on_account_amount" = "payments"."amount" + "payments"."tds_amount" - "payments"."allocated_total")
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "tan" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "opening_balance" numeric(15, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "opening_balance_date" date;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "tds_pct" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "opening_balance" numeric(15, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "opening_balance_date" date;--> statement-breakpoint
ALTER TABLE "purchase_bills" ADD COLUMN "paid_amount" numeric(15, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_purchase_bill_id_purchase_bills_id_fk" FOREIGN KEY ("purchase_bill_id") REFERENCES "public"."purchase_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_posted_by_user_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_allocations_company_idx" ON "payment_allocations" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_bill_idx" ON "payment_allocations" USING btree ("company_id","purchase_bill_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocations_payment_bill_uq" ON "payment_allocations" USING btree ("payment_id","purchase_bill_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocations_payment_opening_uq" ON "payment_allocations" USING btree ("payment_id") WHERE "payment_allocations"."target_type" = 'OPENING';--> statement-breakpoint
CREATE UNIQUE INDEX "payments_company_number_uq" ON "payments" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "payments_company_date_idx" ON "payments" USING btree ("company_id","document_date");--> statement-breakpoint
CREATE INDEX "payments_supplier_idx" ON "payments" USING btree ("company_id","supplier_id");--> statement-breakpoint
CREATE INDEX "payments_number_trgm_idx" ON "payments" USING gin ("number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "payments_reference_trgm_idx" ON "payments" USING gin ("reference_no" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_opening_balance_ck" CHECK ("customers"."opening_balance" >= 0 and ("customers"."opening_balance" = 0 or "customers"."opening_balance_date" is not null));--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tds_pct_ck" CHECK ("suppliers"."tds_pct" between 0 and 100);--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_opening_balance_ck" CHECK ("suppliers"."opening_balance" >= 0 and ("suppliers"."opening_balance" = 0 or "suppliers"."opening_balance_date" is not null));--> statement-breakpoint
ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bills_paid_amount_ck" CHECK ("purchase_bills"."paid_amount" >= 0 and "purchase_bills"."paid_amount" <= "purchase_bills"."grand_total");