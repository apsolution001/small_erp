/**
 * Every feature's routes, registered by `buildApp` after the access plugin (so each route's
 * `config.access` is checked at startup). A new feature adds ONE line here.
 */
import type { FastifyPluginAsync } from 'fastify';
import { leadRoutes } from './crm/lead/lead.routes.js';
import { contactRoutes } from './crm/contact/contact.routes.js';
import { followUpRoutes } from './crm/follow-up/follow-up.routes.js';
import { opportunityRoutes } from './crm/opportunity/opportunity.routes.js';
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
};
