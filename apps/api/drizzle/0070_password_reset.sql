CREATE TABLE "password_reset_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"email" text NOT NULL,
	"user_id" uuid,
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
	CONSTRAINT "password_reset_requests_email_lower_ck" CHECK ("password_reset_requests"."email" = lower("password_reset_requests"."email")),
	CONSTRAINT "password_reset_requests_verified_ck" CHECK ("password_reset_requests"."verified_at" is null or "password_reset_requests"."user_id" is not null),
	CONSTRAINT "password_reset_requests_completed_ck" CHECK ("password_reset_requests"."completed_at" is null or "password_reset_requests"."verified_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "password_reset_requests" ADD CONSTRAINT "password_reset_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "password_reset_requests_token_uq" ON "password_reset_requests" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "password_reset_requests_email_idx" ON "password_reset_requests" USING btree ("email","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "password_reset_requests_user_idx" ON "password_reset_requests" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "password_reset_requests_expires_idx" ON "password_reset_requests" USING btree ("expires_at");