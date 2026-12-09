-- Purchase + Inventory documents: Row-Level Security on every new company table
-- (multi-tenant-rules skill). Same pattern as 0003 / 0006 / 0008.
ALTER TABLE "purchase_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_orders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_orders_tenant_isolation" ON "purchase_orders"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_order_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_order_lines_tenant_isolation" ON "purchase_order_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "goods_receipts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "goods_receipts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "goods_receipts_tenant_isolation" ON "goods_receipts"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "goods_receipt_lines_tenant_isolation" ON "goods_receipt_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "purchase_bills" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_bills" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_bills_tenant_isolation" ON "purchase_bills"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_bill_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_bill_lines_tenant_isolation" ON "purchase_bill_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "purchase_bill_goods_receipts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_bill_goods_receipts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_bill_goods_receipts_tenant_isolation" ON "purchase_bill_goods_receipts"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "purchase_returns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_returns" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_returns_tenant_isolation" ON "purchase_returns"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_return_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_return_lines_tenant_isolation" ON "purchase_return_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "opening_stocks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "opening_stocks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "opening_stocks_tenant_isolation" ON "opening_stocks"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "opening_stock_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "opening_stock_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "opening_stock_lines_tenant_isolation" ON "opening_stock_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "stock_adjustments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_adjustments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_adjustments_tenant_isolation" ON "stock_adjustments"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
--> statement-breakpoint
ALTER TABLE "stock_adjustment_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_adjustment_lines_tenant_isolation" ON "stock_adjustment_lines"
  USING ("company_id" = app_current_company())
  WITH CHECK ("company_id" = app_current_company());
