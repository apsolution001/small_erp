/**
 * The tenant root: one row per organization using the app. Every business table points here with
 * `company_id` (multi-tenant-rules skill); this table itself has no `company_id`.
 */
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn } from './columns.js';

export const companies = pgTable('companies', {
  id: idColumn(),
  name: text('name').notNull(),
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
  ...auditTimestamps(),
});
