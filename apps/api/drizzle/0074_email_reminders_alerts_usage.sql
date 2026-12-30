CREATE TABLE "low_stock_alert_items" (
	"company_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"alerted_on" date NOT NULL,
	CONSTRAINT "low_stock_alert_items_pk" PRIMARY KEY("company_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "low_stock_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"to_email" text NOT NULL,
	"alert_date" date NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "low_stock_emails_status_ck" CHECK ("low_stock_emails"."status" in ('PENDING', 'SENT', 'FAILED')),
	CONSTRAINT "low_stock_emails_sent_ck" CHECK (("low_stock_emails"."status" = 'SENT') = ("low_stock_emails"."sent_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "email_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "email_usage_kind_ck" CHECK ("email_usage"."kind" in ('INVOICE', 'PAYMENT_REMINDER', 'LOW_STOCK_ALERT', 'PASSWORD_RESET', 'BILLING'))
);
--> statement-breakpoint
ALTER TABLE "invoice_emails" DROP CONSTRAINT "invoice_emails_failure_ck";--> statement-breakpoint
DROP INDEX "invoice_emails_waiting_uq";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "low_stock_email_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_emails" ADD COLUMN "kind" text DEFAULT 'INVOICE' NOT NULL;--> statement-breakpoint
ALTER TABLE "low_stock_alert_items" ADD CONSTRAINT "low_stock_alert_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "low_stock_alert_items" ADD CONSTRAINT "low_stock_alert_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "low_stock_emails" ADD CONSTRAINT "low_stock_emails_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "low_stock_emails" ADD CONSTRAINT "low_stock_emails_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_usage" ADD CONSTRAINT "email_usage_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_usage" ADD CONSTRAINT "email_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "low_stock_alert_items_item_idx" ON "low_stock_alert_items" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "low_stock_emails_day_uq" ON "low_stock_emails" USING btree ("company_id","alert_date","user_id");--> statement-breakpoint
CREATE INDEX "low_stock_emails_due_idx" ON "low_stock_emails" USING btree ("next_attempt_at") WHERE "low_stock_emails"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "email_usage_company_sent_idx" ON "email_usage" USING btree ("company_id","sent_at");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_emails_waiting_uq" ON "invoice_emails" USING btree ("company_id","sales_invoice_id","kind","to_email") WHERE "invoice_emails"."status" = 'PENDING';--> statement-breakpoint
ALTER TABLE "invoice_emails" ADD CONSTRAINT "invoice_emails_kind_ck" CHECK ("invoice_emails"."kind" in ('INVOICE', 'REMINDER'));--> statement-breakpoint
ALTER TABLE "invoice_emails" ADD CONSTRAINT "invoice_emails_failure_ck" CHECK (("invoice_emails"."status" = 'FAILED') = ("invoice_emails"."failure" is not null) and ("invoice_emails"."failure" is null or "invoice_emails"."failure" in ('REFUSED', 'GAVE_UP', 'NOT_POSTED', 'NOT_OVERDUE')));