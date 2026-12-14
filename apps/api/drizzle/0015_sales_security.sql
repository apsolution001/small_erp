-- Sales documents: Row-Level Security on every new company table
-- (multi-tenant-rules skill). Same pattern as 0003 / 0006 / 0008 / 0012.
ALTER TABLE "quotations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "quotations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "quotations_tenant_isolation" ON "quotations"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "quotation_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "quotation_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "quotation_lines_tenant_isolation" ON "quotation_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "sales_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_orders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_orders_tenant_isolation" ON "sales_orders"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "sales_order_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_order_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_order_lines_tenant_isolation" ON "sales_order_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "delivery_challans" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "delivery_challans" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "delivery_challans_tenant_isolation" ON "delivery_challans"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "delivery_challan_lines_tenant_isolation" ON "delivery_challan_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "sales_invoices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_invoices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_invoices_tenant_isolation" ON "sales_invoices"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_invoice_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_invoice_lines_tenant_isolation" ON "sales_invoice_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "sales_invoice_delivery_challans" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_invoice_delivery_challans" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_invoice_delivery_challans_tenant_isolation" ON "sales_invoice_delivery_challans"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "sales_returns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_returns" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_returns_tenant_isolation" ON "sales_returns"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "sales_return_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_return_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_return_lines_tenant_isolation" ON "sales_return_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
