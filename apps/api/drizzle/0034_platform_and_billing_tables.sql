CREATE TABLE "platform_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform_user_id" uuid,
	"company_id" uuid,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" uuid,
	"changes" jsonb,
	"outcome" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"request_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_audit_log_outcome_ck" CHECK ("platform_audit_log"."outcome" in ('success', 'denied', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "platform_document_series" (
	"series" text NOT NULL,
	"period_mmyy" text NOT NULL,
	"last_no" integer NOT NULL,
	CONSTRAINT "platform_document_series_series_period_mmyy_pk" PRIMARY KEY("series","period_mmyy"),
	CONSTRAINT "platform_document_series_series_ck" CHECK ("platform_document_series"."series" ~ '^[A-Z]{3}$'),
	CONSTRAINT "platform_document_series_last_no_ck" CHECK ("platform_document_series"."last_no" between 0 and 9999),
	CONSTRAINT "platform_document_series_period_ck" CHECK ("platform_document_series"."period_mmyy" ~ '^(0[1-9]|1[0-2])[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "platform_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform_user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "platform_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_users_email_lower_ck" CHECK ("platform_users"."email" = lower("platform_users"."email"))
);
--> statement-breakpoint
CREATE TABLE "company_subscriptions" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"trial_ends_on" date NOT NULL,
	"paid_until" date,
	"billing_anchor_day" smallint,
	"seats" integer DEFAULT 1 NOT NULL,
	"suspended_at" timestamp with time zone,
	"suspended_reason" text,
	"suspended_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_subscriptions_seats_ck" CHECK ("company_subscriptions"."seats" >= 1),
	CONSTRAINT "company_subscriptions_anchor_ck" CHECK ("company_subscriptions"."billing_anchor_day" is null or "company_subscriptions"."billing_anchor_day" between 1 and 31),
	CONSTRAINT "company_subscriptions_paid_anchor_ck" CHECK (("company_subscriptions"."paid_until" is null) = ("company_subscriptions"."billing_anchor_day" is null)),
	CONSTRAINT "company_subscriptions_suspended_ck" CHECK (("company_subscriptions"."suspended_at" is null) = ("company_subscriptions"."suspended_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "subscription_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text NOT NULL,
	"seats" integer NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"amount" numeric(15, 2) NOT NULL,
	"received_on" date NOT NULL,
	"mode" text NOT NULL,
	"reference" text,
	"note" text,
	"source" text DEFAULT 'MANUAL' NOT NULL,
	"status" text DEFAULT 'POSTED' NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_payments_kind_ck" CHECK ("subscription_payments"."kind" in ('SUBSCRIPTION', 'EXTRA_SEATS')),
	CONSTRAINT "subscription_payments_mode_ck" CHECK ("subscription_payments"."mode" in ('UPI', 'BANK', 'CASH', 'CHEQUE')),
	CONSTRAINT "subscription_payments_source_ck" CHECK ("subscription_payments"."source" in ('MANUAL')),
	CONSTRAINT "subscription_payments_status_ck" CHECK ("subscription_payments"."status" in ('POSTED', 'CANCELLED')),
	CONSTRAINT "subscription_payments_seats_ck" CHECK ("subscription_payments"."seats" >= 1),
	CONSTRAINT "subscription_payments_amount_ck" CHECK ("subscription_payments"."amount" > 0),
	CONSTRAINT "subscription_payments_period_ck" CHECK ("subscription_payments"."period_to" >= "subscription_payments"."period_from"),
	CONSTRAINT "subscription_payments_number_ck" CHECK ("subscription_payments"."number" ~ '^SUB-(0[1-9]|1[0-2])[0-9]{2}-[0-9]{4}$'),
	CONSTRAINT "subscription_payments_manual_creator_ck" CHECK ("subscription_payments"."source" <> 'MANUAL' or "subscription_payments"."created_by" is not null),
	CONSTRAINT "subscription_payments_cancel_ck" CHECK (("subscription_payments"."status" = 'CANCELLED') = ("subscription_payments"."cancelled_at" is not null and "subscription_payments"."cancel_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "platform_audit_log" ADD CONSTRAINT "platform_audit_log_platform_user_id_platform_users_id_fk" FOREIGN KEY ("platform_user_id") REFERENCES "public"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_audit_log" ADD CONSTRAINT "platform_audit_log_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_sessions" ADD CONSTRAINT "platform_sessions_platform_user_id_platform_users_id_fk" FOREIGN KEY ("platform_user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD CONSTRAINT "company_subscriptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD CONSTRAINT "company_subscriptions_suspended_by_platform_users_id_fk" FOREIGN KEY ("suspended_by") REFERENCES "public"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_cancelled_by_platform_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_created_by_platform_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_audit_log_created_idx" ON "platform_audit_log" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "platform_audit_log_company_idx" ON "platform_audit_log" USING btree ("company_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "platform_audit_log_user_idx" ON "platform_audit_log" USING btree ("platform_user_id");--> statement-breakpoint
CREATE INDEX "platform_audit_log_entity_idx" ON "platform_audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "platform_sessions_user_idx" ON "platform_sessions" USING btree ("platform_user_id");--> statement-breakpoint
CREATE INDEX "platform_sessions_expires_idx" ON "platform_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_users_email_uq" ON "platform_users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "company_subscriptions_paid_until_idx" ON "company_subscriptions" USING btree ("paid_until");--> statement-breakpoint
CREATE INDEX "company_subscriptions_trial_ends_idx" ON "company_subscriptions" USING btree ("trial_ends_on");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_payments_number_uq" ON "subscription_payments" USING btree ("number");--> statement-breakpoint
CREATE INDEX "subscription_payments_company_idx" ON "subscription_payments" USING btree ("company_id","received_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "subscription_payments_received_idx" ON "subscription_payments" USING btree ("received_on");--> statement-breakpoint
CREATE INDEX "subscription_payments_number_trgm_idx" ON "subscription_payments" USING gin ("number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "subscription_payments_reference_trgm_idx" ON "subscription_payments" USING gin ("reference" gin_trgm_ops);