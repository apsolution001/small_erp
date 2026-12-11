/**
 * Every feature's routes, registered by `buildApp` after the access plugin (so each route's
 * `config.access` is checked at startup). A new feature adds ONE line here.
 */
import type { FastifyPluginAsync } from 'fastify';
import { leadRoutes } from './crm/lead/lead.routes.js';
import { contactRoutes } from './crm/contact/contact.routes.js';
import { followUpRoutes } from './crm/follow-up/follow-up.routes.js';
import { opportunityRoutes } from './crm/opportunity/opportunity.routes.js';
import { purchaseOrderRoutes } from './purchase/order/order.routes.js';
import { goodsReceiptRoutes } from './purchase/receipt/receipt.routes.js';
import { purchaseBillRoutes } from './purchase/bill/bill.routes.js';
import { purchaseReturnRoutes } from './purchase/return/return.routes.js';
import { openingStockRoutes } from './inventory/opening-stock/opening-stock.routes.js';
import { stockAdjustmentRoutes } from './inventory/adjustment/adjustment.routes.js';
import { stockLedgerRoutes } from './inventory/stock-ledger/stock-ledger.routes.js';
import { stockOnHandRoutes } from './inventory/stock-on-hand/stock-on-hand.routes.js';
import { lowStockRoutes } from './inventory/low-stock/low-stock.routes.js';
import { paymentRoutes } from './accounts/payment/payment.routes.js';
import { partyLedgerRoutes } from './accounts/ledger/ledger.routes.js';
import { outstandingRoutes } from './accounts/outstanding/outstanding.routes.js';
import { gstTdsRoutes } from './accounts/gst-tds/gst-tds.routes.js';
import { customerRoutes } from './masters/customer/customer.routes.js';
import { itemRoutes } from './masters/item/item.routes.js';
import { paymentTermRoutes } from './masters/payment-term/payment-term.routes.js';
import { supplierRoutes } from './masters/supplier/supplier.routes.js';
import { uomRoutes } from './masters/uom/uom.routes.js';
import { warehouseRoutes } from './masters/warehouse/warehouse.routes.js';
import { companySettingsRoutes } from './settings/company/company.routes.js';
import { roleRoutes } from './settings/roles/roles.routes.js';
import { userRoutes } from './settings/users/users.routes.js';

export const moduleRoutes: FastifyPluginAsync = async (app) => {
  // Settings
  await app.register(roleRoutes);
  await app.register(userRoutes);
  await app.register(companySettingsRoutes);
  // Masters
  await app.register(uomRoutes);
  await app.register(paymentTermRoutes);
  await app.register(warehouseRoutes);
  await app.register(customerRoutes);
  await app.register(supplierRoutes);
  await app.register(itemRoutes);
  // CRM
  await app.register(leadRoutes);
  await app.register(contactRoutes);
  await app.register(followUpRoutes);
  await app.register(opportunityRoutes);
  // Purchase
  await app.register(purchaseOrderRoutes);
  await app.register(goodsReceiptRoutes);
  await app.register(purchaseBillRoutes);
  await app.register(purchaseReturnRoutes);
  // Inventory
  await app.register(openingStockRoutes);
  await app.register(stockAdjustmentRoutes);
  await app.register(stockLedgerRoutes);
  await app.register(stockOnHandRoutes);
  await app.register(lowStockRoutes);
  // Accounts
  await app.register(paymentRoutes);
  await app.register(partyLedgerRoutes);
  await app.register(outstandingRoutes);
  await app.register(gstTdsRoutes);
};
