ALTER TABLE "leads" DROP CONSTRAINT "leads_status_ck";--> statement-breakpoint
ALTER TABLE "leads" DROP CONSTRAINT "leads_converted_ck";--> statement-breakpoint
ALTER TABLE "leads" DROP CONSTRAINT "leads_converted_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "quotations" DROP CONSTRAINT "quotations_opportunity_id_opportunities_id_fk";
--> statement-breakpoint
DROP INDEX "leads_company_status_idx";--> statement-breakpoint
DROP INDEX "quotations_opportunity_idx";--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "stage_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "leads" DROP COLUMN "converted_customer_id";--> statement-breakpoint
ALTER TABLE "quotations" DROP COLUMN "opportunity_id";