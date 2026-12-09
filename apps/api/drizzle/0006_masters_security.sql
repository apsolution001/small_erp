-- Masters (Wave 1): Row-Level Security on every new company table, and default document
-- prefixes for companies that signed up before this migration (multi-tenant-rules and
-- document-numbering skills). Same pattern as "uoms" in 0003.
ALTER TABLE "payment_terms" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_terms" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "payment_terms_tenant_isolation" ON "payment_terms"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "warehouses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "warehouses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "warehouses_tenant_isolation" ON "warehouses"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "customers_tenant_isolation" ON "customers"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "suppliers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "suppliers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "suppliers_tenant_isolation" ON "suppliers"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "items_tenant_isolation" ON "items"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "document_prefixes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "document_prefixes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "document_prefixes_tenant_isolation" ON "document_prefixes"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
-- Default prefixes (packages/shared/src/masters/company.ts DOCUMENT_TYPES, frozen here on
-- 2026-12-09) for every company that exists now; new companies get them at sign-up.
INSERT INTO "document_prefixes" ("company_id", "document_type", "prefix")
SELECT c."id", d."document_type", d."prefix"
FROM "companies" c
CROSS JOIN (VALUES
  ('quotation', 'QUO'),
  ('salesOrder', 'SOR'),
  ('deliveryChallan', 'DCH'),
  ('salesInvoice', 'INV'),
  ('salesReturn', 'SRT'),
  ('receipt', 'RCP'),
  ('openingStock', 'OPS'),
  ('purchaseOrder', 'POR'),
  ('goodsReceipt', 'GRN'),
  ('purchaseBill', 'PBL'),
  ('purchaseReturn', 'PRT'),
  ('payment', 'PAY'),
  ('stockAdjustment', 'ADJ'),
  ('stockTransfer', 'STR'),
  ('dailyProduction', 'PRD')
) AS d("document_type", "prefix")
ON CONFLICT DO NOTHING;
