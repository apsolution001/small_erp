CREATE TABLE "user_dashboard_layouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"preset" text NOT NULL,
	"layout" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_dashboard_layouts_preset_ck" CHECK ("user_dashboard_layouts"."preset" in ('owner', 'sales', 'store', 'accounts', 'production')),
	CONSTRAINT "user_dashboard_layouts_layout_ck" CHECK (jsonb_typeof("user_dashboard_layouts"."layout") = 'array')
);
--> statement-breakpoint
ALTER TABLE "user_dashboard_layouts" ADD CONSTRAINT "user_dashboard_layouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_dashboard_layouts" ADD CONSTRAINT "user_dashboard_layouts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_dashboard_layouts_company_id_idx" ON "user_dashboard_layouts" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_dashboard_layouts_company_user_uq" ON "user_dashboard_layouts" USING btree ("company_id","user_id");