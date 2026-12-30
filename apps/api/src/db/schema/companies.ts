/**
 * The tenant root: one row per organization using the app. Every business table points here with
 * `company_id` (multi-tenant-rules skill); this table itself has no `company_id`.
 */
import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn } from './columns.js';

export const companies = pgTable('companies', {
  id: idColumn(),
  name: text('name').notNull(),
  /** Shared `BusinessType`, chosen at sign-up; null for organizations from before 2026-12-29. */
  businessType: text('business_type'),
  // Company settings screen (all optional; GSTIN / PAN / pincode formats checked by the API).
  gstin: text('gstin'),
  pan: text('pan'),
  /** TAN for TDS (format checked by the API); shown on the GST & TDS summary. */
  tan: text('tan'),
  address: text('address'),
  city: text('city'),
  stateCode: text('state_code'),
  pincode: text('pincode'),
  phone: text('phone'),
  email: text('email'),
  // Logo file on our server disk (FILE_STORAGE_DIR/<companyId>/<logoFileName>); null = no logo.
  logoFileName: text('logo_file_name'),
  logoUpdatedAt: timestamp('logo_updated_at', { withTimezone: true }),
  /**
   * Sales posting settings (owner, 2026-12-23): true = saved as a draft and posted separately;
   * false = saving posts the document at once.
   */
  quotationPostingRequired: boolean('quotation_posting_required').notNull().default(true),
  salesOrderPostingRequired: boolean('sales_order_posting_required').notNull().default(true),
  /** Purchase posting settings (owner, 2026-12-23), with the same meaning. */
  purchaseOrderPostingRequired: boolean('purchase_order_posting_required').notNull().default(true),
  goodsReceiptPostingRequired: boolean('goods_receipt_posting_required').notNull().default(true),
  purchaseBillPostingRequired: boolean('purchase_bill_posting_required').notNull().default(true),
  purchaseReturnPostingRequired: boolean('purchase_return_posting_required')
    .notNull()
    .default(true),
  /** Email alerts to the Admins (owner, 2026-12-30), see shared `settings/email-alerts.ts`. */
  lowStockEmailEnabled: boolean('low_stock_email_enabled').notNull().default(true),
  ...auditTimestamps(),
});
