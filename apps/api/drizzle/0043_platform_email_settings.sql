CREATE TABLE "platform_email_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"security" text NOT NULL,
	"username" text NOT NULL,
	"password_sealed" text NOT NULL,
	"from_address" text NOT NULL,
	"from_name" text NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_email_settings_single_row_ck" CHECK ("platform_email_settings"."id" = 1),
	CONSTRAINT "platform_email_settings_port_ck" CHECK ("platform_email_settings"."port" between 1 and 65535),
	CONSTRAINT "platform_email_settings_security_ck" CHECK ("platform_email_settings"."security" in ('starttls', 'ssl', 'none')),
	CONSTRAINT "platform_email_settings_host_ck" CHECK (length("platform_email_settings"."host") between 1 and 253),
	CONSTRAINT "platform_email_settings_username_ck" CHECK (length("platform_email_settings"."username") between 1 and 254),
	CONSTRAINT "platform_email_settings_password_ck" CHECK ("platform_email_settings"."password_sealed" like 'v1.%'),
	CONSTRAINT "platform_email_settings_from_name_ck" CHECK (length("platform_email_settings"."from_name") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "platform_email_settings" ADD CONSTRAINT "platform_email_settings_updated_by_platform_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."platform_users"("id") ON DELETE no action ON UPDATE no action;