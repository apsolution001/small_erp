/**
 * Browser paths of the master admin area. Everything lives under `/platform`, apart from the
 * organization app's paths, so the two logins never share a page.
 */
export const PLATFORM_HOME = '/platform';

export const PLATFORM_PATHS = {
  home: PLATFORM_HOME,
  login: `${PLATFORM_HOME}/login`,
  changePassword: `${PLATFORM_HOME}/change-password`,
  organizations: `${PLATFORM_HOME}/organizations`,
  newOrganization: `${PLATFORM_HOME}/organizations/new`,
  organization: (id: string) => `${PLATFORM_HOME}/organizations/${encodeURIComponent(id)}`,
  recordPayment: (id: string) =>
    `${PLATFORM_HOME}/organizations/${encodeURIComponent(id)}/payments/new`,
  payments: `${PLATFORM_HOME}/payments`,
  due: `${PLATFORM_HOME}/due`,
  loginAudit: `${PLATFORM_HOME}/login-audit`,
  activity: `${PLATFORM_HOME}/activity`,
  announcements: `${PLATFORM_HOME}/announcements`,
  emailSettings: `${PLATFORM_HOME}/email-settings`,
  team: `${PLATFORM_HOME}/team`,
  newTeamMember: `${PLATFORM_HOME}/team/new`,
  billingSettings: `${PLATFORM_HOME}/billing-settings`,
} as const;
