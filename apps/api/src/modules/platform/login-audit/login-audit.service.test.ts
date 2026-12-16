/**
 * `toLoginAuditRow` without a database: which reason a row tells and its readable label. The
 * database side (rows written by the real login and password-change flows) is in
 * login-audit.test.ts.
 */
import { LOGIN_AUDIT_REASONS } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import type { LoginEventRow } from './login-audit.repo.js';
import { toLoginAuditRow } from './login-audit.service.js';

function row(overrides: Partial<LoginEventRow>): LoginEventRow {
  return {
    id: '7b0c1c55-2f55-4d36-9f0e-4f8f0b7a1c01',
    created_at: '2030-06-15T06:00:00.000Z',
    source: 'organization',
    action: 'auth.login.failed',
    result: 'failed',
    org_id: null,
    org_name: null,
    user_id: null,
    user_name: null,
    user_email: null,
    typed_email: null,
    reason: null,
    ip: null,
    user_agent: null,
    ...overrides,
  };
}

describe('toLoginAuditRow: reason and label', () => {
  it('a refused login tells its reason', () => {
    const shown = toLoginAuditRow(row({ reason: 'unknown_email', typed_email: 'x@example.com' }));
    expect(shown).toMatchObject({
      result: 'failed',
      reason: 'unknown_email',
      reasonLabel: 'Unknown email',
      typedEmail: 'x@example.com',
    });
  });

  it('a login lockout (also an anonymous one) repeats no reason: the generic lockout label', () => {
    const shown = toLoginAuditRow(
      row({
        action: 'auth.lockout.engaged',
        result: 'locked',
        reason: 'unknown_email',
        typed_email: 'ghost@example.com',
      }),
    );
    expect(shown).toMatchObject({
      organization: null,
      user: null,
      typedEmail: 'ghost@example.com',
      reason: null,
      reasonLabel: 'Lockout started (too many failed attempts)',
    });
  });

  it('a lockout from "Change password" tells its own reason and label', () => {
    const shown = toLoginAuditRow(
      row({
        action: 'auth.lockout.engaged',
        result: 'locked',
        reason: 'password_change_failed',
        org_id: '7b0c1c55-2f55-4d36-9f0e-4f8f0b7a1c02',
        org_name: 'Acme',
        user_id: '7b0c1c55-2f55-4d36-9f0e-4f8f0b7a1c03',
        user_name: 'Asha',
        user_email: 'asha@example.com',
      }),
    );
    expect(shown).toMatchObject({
      result: 'locked',
      reason: 'password_change_failed',
      reasonLabel: LOGIN_AUDIT_REASONS.password_change_failed,
      typedEmail: null,
      user: { email: 'asha@example.com' },
    });
  });

  it('an unknown or missing reason falls back to the event label', () => {
    expect(toLoginAuditRow(row({ reason: 'something_new' }))).toMatchObject({
      reason: null,
      reasonLabel: 'Login refused',
    });
    expect(
      toLoginAuditRow(row({ action: 'auth.lockout.engaged', result: 'locked', reason: null })),
    ).toMatchObject({ reason: null, reasonLabel: 'Lockout started (too many failed attempts)' });
  });

  it('success and logout rows never tell a reason', () => {
    expect(
      toLoginAuditRow(
        row({ action: 'auth.login.success', result: 'success', reason: 'wrong_password' }),
      ),
    ).toMatchObject({ reason: null, reasonLabel: 'Logged in' });
    expect(
      toLoginAuditRow(
        row({ action: 'auth.logout', result: 'logout', reason: 'password_change_failed' }),
      ),
    ).toMatchObject({ reason: null, reasonLabel: 'Logged out' });
  });
});
