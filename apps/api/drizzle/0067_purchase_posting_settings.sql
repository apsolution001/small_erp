ALTER TABLE "companies" ADD COLUMN "purchase_order_posting_required" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "goods_receipt_posting_required" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "purchase_bill_posting_required" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "purchase_return_posting_required" boolean DEFAULT true NOT NULL;