CREATE TABLE "invoice_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"sales_invoice_id" uuid NOT NULL,
	"to_email" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"failure" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_emails_status_ck" CHECK ("invoice_emails"."status" in ('PENDING', 'SENT', 'FAILED')),
	CONSTRAINT "invoice_emails_failure_ck" CHECK (("invoice_emails"."status" = 'FAILED') = ("invoice_emails"."failure" is not null) and ("invoice_emails"."failure" is null or "invoice_emails"."failure" in ('REFUSED', 'GAVE_UP', 'NOT_POSTED'))),
	CONSTRAINT "invoice_emails_sent_ck" CHECK (("invoice_emails"."status" = 'SENT') = ("invoice_emails"."sent_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "invoice_emails" ADD CONSTRAINT "invoice_emails_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_emails" ADD CONSTRAINT "invoice_emails_sales_invoice_id_sales_invoices_id_fk" FOREIGN KEY ("sales_invoice_id") REFERENCES "public"."sales_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_emails" ADD CONSTRAINT "invoice_emails_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_emails_waiting_uq" ON "invoice_emails" USING btree ("company_id","sales_invoice_id","to_email") WHERE "invoice_emails"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "invoice_emails_company_created_idx" ON "invoice_emails" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "invoice_emails_invoice_idx" ON "invoice_emails" USING btree ("sales_invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_emails_due_idx" ON "invoice_emails" USING btree ("next_attempt_at") WHERE "invoice_emails"."status" = 'PENDING';