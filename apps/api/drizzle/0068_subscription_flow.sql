CREATE TABLE "billing_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reference" text NOT NULL,
	"to_email" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_emails_kind_ck" CHECK ("billing_emails"."kind" in ('TRIAL_DAY_7', 'TRIAL_DAY_11', 'TRIAL_DAY_13', 'GST_INVOICE', 'PAYMENT_FAILED')),
	CONSTRAINT "billing_emails_status_ck" CHECK ("billing_emails"."status" in ('PENDING', 'SENT', 'FAILED'))
);
--> statement-breakpoint
CREATE TABLE "company_billing_details" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"gstin" text,
	"address" text NOT NULL,
	"city" text NOT NULL,
	"state_code" text NOT NULL,
	"pincode" text NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gateway_events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'RECEIVED' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gateway_events_status_ck" CHECK ("gateway_events"."status" in ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED'))
);
--> statement-breakpoint
CREATE TABLE "gateway_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_id" text NOT NULL,
	"interval" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"gateway_plan_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gateway_plans_interval_ck" CHECK ("gateway_plans"."interval" in ('MONTHLY', 'YEARLY')),
	CONSTRAINT "gateway_plans_amount_ck" CHECK ("gateway_plans"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "gateway_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"gateway_subscription_id" text NOT NULL,
	"interval" text NOT NULL,
	"seats" integer NOT NULL,
	"total_amount" numeric(15, 2) NOT NULL,
	"status" text DEFAULT 'CREATED' NOT NULL,
	"starts_on" date,
	"created_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gateway_subscriptions_interval_ck" CHECK ("gateway_subscriptions"."interval" in ('MONTHLY', 'YEARLY')),
	CONSTRAINT "gateway_subscriptions_seats_ck" CHECK ("gateway_subscriptions"."seats" >= 1),
	CONSTRAINT "gateway_subscriptions_amount_ck" CHECK ("gateway_subscriptions"."total_amount" > 0),
	CONSTRAINT "gateway_subscriptions_status_ck" CHECK ("gateway_subscriptions"."status" in ('CREATED', 'AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED', 'CANCELLED', 'COMPLETED'))
);
--> statement-breakpoint
CREATE TABLE "signup_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"mobile" text NOT NULL,
	"password_hash" text NOT NULL,
	"otp_hash" text NOT NULL,
	"otp_expires_at" timestamp with time zone NOT NULL,
	"otp_attempts" integer DEFAULT 0 NOT NULL,
	"otp_sent_at" timestamp with time zone NOT NULL,
	"otp_send_count" integer DEFAULT 1 NOT NULL,
	"verified_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signup_requests_email_lower_ck" CHECK ("signup_requests"."email" = lower("signup_requests"."email")),
	CONSTRAINT "signup_requests_completed_ck" CHECK ("signup_requests"."completed_at" is null or "signup_requests"."verified_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "platform_billing_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"legal_name" text NOT NULL,
	"gstin" text NOT NULL,
	"address" text NOT NULL,
	"city" text NOT NULL,
	"state_code" text NOT NULL,
	"pincode" text NOT NULL,
	"email" text NOT NULL,
	"sac_code" text NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_billing_settings_single_row_ck" CHECK ("platform_billing_settings"."id" = 1),
	CONSTRAINT "platform_billing_settings_state_ck" CHECK (left("platform_billing_settings"."gstin", 2) = "platform_billing_settings"."state_code")
);
--> statement-breakpoint
ALTER TABLE "subscription_payments" DROP CONSTRAINT "subscription_payments_mode_ck";--> statement-breakpoint
ALTER TABLE "subscription_payments" DROP CONSTRAINT "subscription_payments_source_ck";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "business_type" text;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "gst_rate" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "taxable_amount" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "cgst_amount" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "sgst_amount" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "igst_amount" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "invoice_parties" jsonb;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "gateway_payment_id" text;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "gateway_subscription_id" uuid;--> statement-breakpoint
ALTER TABLE "billing_emails" ADD CONSTRAINT "billing_emails_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_billing_details" ADD CONSTRAINT "company_billing_details_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_billing_details" ADD CONSTRAINT "company_billing_details_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_subscriptions" ADD CONSTRAINT "gateway_subscriptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_subscriptions" ADD CONSTRAINT "gateway_subscriptions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_billing_settings" ADD CONSTRAINT "platform_billing_settings_updated_by_platform_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_emails_once_uq" ON "billing_emails" USING btree ("company_id","kind","reference");--> statement-breakpoint
CREATE INDEX "billing_emails_due_idx" ON "billing_emails" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "gateway_events_status_idx" ON "gateway_events" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_plans_price_uq" ON "gateway_plans" USING btree ("key_id","interval","amount_paise");--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_subscriptions_gateway_uq" ON "gateway_subscriptions" USING btree ("gateway_subscription_id");--> statement-breakpoint
CREATE INDEX "gateway_subscriptions_company_idx" ON "gateway_subscriptions" USING btree ("company_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "signup_requests_token_uq" ON "signup_requests" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "signup_requests_email_idx" ON "signup_requests" USING btree ("email","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "signup_requests_expires_idx" ON "signup_requests" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_gateway_subscription_id_gateway_subscriptions_id_fk" FOREIGN KEY ("gateway_subscription_id") REFERENCES "public"."gateway_subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_payments_gateway_payment_uq" ON "subscription_payments" USING btree ("gateway_payment_id");--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_gateway_ck" CHECK (("subscription_payments"."source" = 'RAZORPAY') = ("subscription_payments"."gateway_payment_id" is not null));--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_gst_ck" CHECK (num_nulls("subscription_payments"."gst_rate", "subscription_payments"."taxable_amount", "subscription_payments"."cgst_amount", "subscription_payments"."sgst_amount", "subscription_payments"."igst_amount", "subscription_payments"."invoice_parties") in (0, 6));--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_gst_total_ck" CHECK ("subscription_payments"."taxable_amount" is null or "subscription_payments"."taxable_amount" + "subscription_payments"."cgst_amount" + "subscription_payments"."sgst_amount" + "subscription_payments"."igst_amount" = "subscription_payments"."amount");--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_mode_ck" CHECK ("subscription_payments"."mode" in ('UPI', 'BANK', 'CASH', 'CHEQUE', 'CARD'));--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_source_ck" CHECK ("subscription_payments"."source" in ('MANUAL', 'RAZORPAY'));