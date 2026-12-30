/**
 * Every feature's routes, registered by `buildApp` after the access plugin (so each route's
 * `config.access` is checked at startup). A new feature adds ONE line here.
 */
import type { FastifyPluginAsync } from 'fastify';
import { leadRoutes } from './crm/lead/lead.routes.js';
import { contactRoutes } from './crm/contact/contact.routes.js';
import { followUpRoutes } from './crm/follow-up/follow-up.routes.js';
import { leadStageRoutes } from './crm/lead-stage/lead-stage.routes.js';
import { quotationRoutes } from './sales/quotation/quotation.routes.js';
import { salesOrderRoutes } from './sales/sales-order/sales-order.routes.js';
import { deliveryChallanRoutes } from './sales/delivery-challan/delivery-challan.routes.js';
import { salesInvoiceRoutes } from './sales/sales-invoice/sales-invoice.routes.js';
import { invoiceEmailRoutes } from './sales/invoice-email/invoice-email.routes.js';
import { salesReturnRoutes } from './sales/sales-return/sales-return.routes.js';
import { purchaseOrderRoutes } from './purchase/order/order.routes.js';
import { goodsReceiptRoutes } from './purchase/receipt/receipt.routes.js';
import { purchaseBillRoutes } from './purchase/bill/bill.routes.js';
import { purchaseReturnRoutes } from './purchase/return/return.routes.js';
import { binRoutes } from './inventory/bin/bin.routes.js';
import { openingStockRoutes } from './inventory/opening-stock/opening-stock.routes.js';
import { stockAdjustmentRoutes } from './inventory/adjustment/adjustment.routes.js';
import { stockTransferRoutes } from './inventory/stock-transfer/stock-transfer.routes.js';
import { stockLedgerRoutes } from './inventory/stock-ledger/stock-ledger.routes.js';
import { stockOnHandRoutes } from './inventory/stock-on-hand/stock-on-hand.routes.js';
import { lowStockRoutes } from './inventory/low-stock/low-stock.routes.js';
import { dailyProductionRoutes } from './production/daily-production/daily-production.routes.js';
import { paymentRoutes } from './accounts/payment/payment.routes.js';
import { receiptRoutes } from './accounts/receipt/receipt.routes.js';
import { partyLedgerRoutes } from './accounts/ledger/ledger.routes.js';
import { outstandingRoutes } from './accounts/outstanding/outstanding.routes.js';
import { gstTdsRoutes } from './accounts/gst-tds/gst-tds.routes.js';
import { contactDuplicateRoutes } from './masters/contact-duplicates/contact-duplicates.routes.js';
import { customerRoutes } from './masters/customer/customer.routes.js';
import { itemRoutes } from './masters/item/item.routes.js';
import { paymentTermRoutes } from './masters/payment-term/payment-term.routes.js';
import { shiftRoutes } from './masters/shift/shift.routes.js';
import { projectRoutes } from './masters/project/project.routes.js';
import { supplierRoutes } from './masters/supplier/supplier.routes.js';
import { uomRoutes } from './masters/uom/uom.routes.js';
import { warehouseRoutes } from './masters/warehouse/warehouse.routes.js';
import { companySettingsRoutes } from './settings/company/company.routes.js';
import { setupProgressRoutes } from './settings/setup-progress/setup-progress.routes.js';
import { checkoutRoutes } from './settings/subscription/checkout.routes.js';
import { subscriptionSettingsRoutes } from './settings/subscription/subscription.routes.js';
import { roleRoutes } from './settings/roles/roles.routes.js';
import { userRoutes } from './settings/users/users.routes.js';
import { excelImportRoutes } from './imports/imports.routes.js';
import { myAnnouncementRoutes } from './me/announcements/my-announcements.routes.js';
import { myProfileRoutes } from './me/profile/profile.routes.js';
import { dashboardLayoutRoutes } from './dashboard/layout/dashboard-layout.routes.js';
import { dashboardWidgetRoutes } from './dashboard/widgets/dashboard-widgets.routes.js';
import { razorpayWebhookRoutes } from './webhooks/razorpay/razorpay-webhook.routes.js';

export const moduleRoutes: FastifyPluginAsync = async (app) => {
  // The signed-in user's own profile
  await app.register(myProfileRoutes);
  await app.register(myAnnouncementRoutes);
  // Dashboard: the user's own layout + one read-only route per widget
  await app.register(dashboardLayoutRoutes);
  await app.register(dashboardWidgetRoutes);
  // Settings
  await app.register(roleRoutes);
  await app.register(userRoutes);
  await app.register(companySettingsRoutes);
  await app.register(subscriptionSettingsRoutes);
  await app.register(checkoutRoutes);
  await app.register(setupProgressRoutes);
  // Masters
  await app.register(uomRoutes);
  await app.register(paymentTermRoutes);
  await app.register(shiftRoutes);
  await app.register(warehouseRoutes);
  await app.register(customerRoutes);
  await app.register(supplierRoutes);
  await app.register(itemRoutes);
  await app.register(contactDuplicateRoutes);
  // CRM
  await app.register(leadStageRoutes);
  await app.register(leadRoutes);
  await app.register(contactRoutes);
  await app.register(followUpRoutes);
  // Sales
  await app.register(quotationRoutes);
  await app.register(salesOrderRoutes);
  await app.register(deliveryChallanRoutes);
  await app.register(salesInvoiceRoutes);
  await app.register(invoiceEmailRoutes);
  await app.register(salesReturnRoutes);
  // Purchase
  await app.register(purchaseOrderRoutes);
  await app.register(goodsReceiptRoutes);
  await app.register(purchaseBillRoutes);
  await app.register(purchaseReturnRoutes);
  // Inventory
  await app.register(binRoutes);
  await app.register(openingStockRoutes);
  await app.register(stockAdjustmentRoutes);
  await app.register(stockTransferRoutes);
  await app.register(stockLedgerRoutes);
  await app.register(stockOnHandRoutes);
  await app.register(lowStockRoutes);
  // Production
  await app.register(dailyProductionRoutes);
  // Projects
  await app.register(projectRoutes);
  // Accounts
  await app.register(paymentRoutes);
  await app.register(receiptRoutes);
  await app.register(partyLedgerRoutes);
  await app.register(outstandingRoutes);
  await app.register(gstTdsRoutes);
  // Excel import (masters + opening stock)
  await app.register(excelImportRoutes);
  // Signed calls from outside services
  await app.register(razorpayWebhookRoutes);
};
