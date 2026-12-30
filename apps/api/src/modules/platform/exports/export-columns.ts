/** Columns of the master admin Excel exports: what the lists show, plus details they leave out. */
import {
  LOGIN_AUDIT_RESULTS,
  ORGANIZATION_HEALTH,
  SUBSCRIPTION_PAYMENT_KINDS,
  SUBSCRIPTION_PAYMENT_MODES,
  SUBSCRIPTION_PAYMENT_SOURCES,
  SUBSCRIPTION_PAYMENT_STATUSES,
  SUBSCRIPTION_STATUSES,
  type OrganizationListRow,
  type PlatformLoginAuditRow,
  type PlatformPaymentRow,
} from '@erp/shared';
import type { XlsxColumn } from '../../../core/export/xlsx.js';
import { indiaDateTime } from './export-rows.js';

export const ORGANIZATION_COLUMNS: readonly XlsxColumn<OrganizationListRow>[] = [
  { header: 'Name', value: (row) => row.name },
  { header: 'Signed up', value: (row) => indiaDateTime(row.createdAt) },
  { header: 'Status', value: (row) => SUBSCRIPTION_STATUSES[row.status] },
  { header: 'Health', value: (row) => row.health && ORGANIZATION_HEALTH[row.health] },
  { header: 'Seats', value: (row) => row.seats },
  { header: 'Active users', value: (row) => row.activeUsers },
  { header: 'Total users', value: (row) => row.totalUsers },
  { header: 'Emails this month', value: (row) => row.emailsThisMonth },
  { header: 'Trial / free ends', value: (row) => row.trialEndsOn },
  { header: 'Paid until', value: (row) => row.paidUntil },
  { header: 'Last used', value: (row) => indiaDateTime(row.lastUsedAt) },
  { header: 'Last login', value: (row) => indiaDateTime(row.lastLoginAt) },
];

export const PAYMENT_COLUMNS: readonly XlsxColumn<PlatformPaymentRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Received on', value: (row) => row.receivedOn },
  { header: 'Organization', value: (row) => row.organization.name },
  { header: 'For', value: (row) => SUBSCRIPTION_PAYMENT_KINDS[row.kind] },
  { header: 'Seats', value: (row) => row.seats },
  { header: 'Period from', value: (row) => row.periodFrom },
  { header: 'Period to', value: (row) => row.periodTo },
  { header: 'Mode', value: (row) => SUBSCRIPTION_PAYMENT_MODES[row.mode] },
  { header: 'Source', value: (row) => SUBSCRIPTION_PAYMENT_SOURCES[row.source] },
  { header: 'Reference', value: (row) => row.reference },
  { header: 'Note', value: (row) => row.note },
  { header: 'Status', value: (row) => SUBSCRIPTION_PAYMENT_STATUSES[row.status] },
  { header: 'Taxable amount', value: (row) => row.taxableAmount, numeric: true },
  { header: 'GST', value: (row) => row.gstAmount, numeric: true },
  { header: 'Amount', value: (row) => row.amount, numeric: true },
  { header: 'Cancelled at', value: (row) => indiaDateTime(row.cancelledAt) },
  { header: 'Cancel reason', value: (row) => row.cancelReason },
];

export const LOGIN_AUDIT_COLUMNS: readonly XlsxColumn<PlatformLoginAuditRow>[] = [
  { header: 'Time', value: (row) => indiaDateTime(row.createdAt) },
  { header: 'User', value: (row) => row.user?.name },
  { header: 'Email', value: (row) => row.user?.email ?? row.typedEmail },
  {
    header: 'Organization',
    value: (row) => (row.source === 'team' ? 'Cipherverse team' : row.organization?.name),
  },
  { header: 'Result', value: (row) => LOGIN_AUDIT_RESULTS[row.result] },
  { header: 'Details', value: (row) => row.reasonLabel },
  { header: 'IP address', value: (row) => row.ip },
  { header: 'Device', value: (row) => row.device },
];
