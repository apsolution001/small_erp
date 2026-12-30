/**
 * Usage and health of an organization for the master admin (SecondBrain `projects/SmallERP/active/
 * admin-panel-upgrade` B5), to follow up before a customer leaves. Part of the organization list,
 * the organization page and the dashboard; counts and times only, never business records.
 *
 * "At risk": nobody used the app for `AT_RISK_DAYS` days. Never used at all counts from the day the
 * organization was created. A suspended or expired organization has no health: it cannot work in
 * the app, and its status already says so.
 */
import { z } from 'zod';

export const AT_RISK_DAYS = 14;

/** Period of "active users" and "records added". */
export const USAGE_DAYS = 30;

export const ORGANIZATION_HEALTH = { healthy: 'In use', at_risk: 'At risk' } as const;
export const organizationHealthSchema = z.enum(['healthy', 'at_risk']);
export type OrganizationHealth = z.infer<typeof organizationHealthSchema>;

export const organizationHealthFieldsSchema = z.object({
  /** Null for a suspended or expired organization. */
  health: organizationHealthSchema.nullable(),
  /** Last time any of its users used the app; null when nobody did yet. */
  lastUsedAt: z.iso.datetime({ offset: true }).nullable(),
});

export const organizationUsageSchema = organizationHealthFieldsSchema.extend({
  /** Users who used the app in the last `USAGE_DAYS` days. */
  activeUsers: z.int().nonnegative(),
});
export type OrganizationUsage = z.infer<typeof organizationUsageSchema>;
