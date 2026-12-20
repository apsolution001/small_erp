ALTER TABLE "contacts" ALTER COLUMN "customer_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contacts_company_supplier_idx" ON "contacts" USING btree ("company_id","supplier_id");--> statement-breakpoint
CREATE INDEX "contacts_company_lead_idx" ON "contacts" USING btree ("company_id","lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_supplier_one_primary_uq" ON "contacts" USING btree ("supplier_id") WHERE "contacts"."is_primary";--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_one_owner_ck" CHECK (num_nonnulls("contacts"."customer_id", "contacts"."supplier_id", "contacts"."lead_id") = 1);--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_lead_not_primary_ck" CHECK ("contacts"."lead_id" is null or not "contacts"."is_primary");