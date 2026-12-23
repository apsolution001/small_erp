ALTER TABLE "companies" ADD COLUMN "quotation_posting_required" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "sales_order_posting_required" boolean DEFAULT true NOT NULL;
