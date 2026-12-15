/**
 * Where the platform login sends a team member: only pages of the master admin area, never
 * another site, never the organization app, never back to the login or change-password page.
 */
import type { PlatformSessionResponse } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  afterPlatformLoginPath,
  currentPlatformTarget,
  platformLoginPath,
  safePlatformNext,
} from './platform-redirects';

describe('safePlatformNext', () => {
  it('keeps pages of the master admin area, with their query and hash', () => {
    expect(safePlatformNext('/platform')).toBe('/platform');
    expect(safePlatformNext('/platform/organizations')).toBe('/platform/organizations');
    expect(safePlatformNext('/platform/payments?status=POSTED#top')).toBe(
      '/platform/payments?status=POSTED#top',
    );
  });

  it('sends everything else to /platform', () => {
    for (const next of [
      null,
      undefined,
      '',
      'platform/organizations',
      '//evil.example/platform',
      'https://evil.example/platform',
      '/\\evil.example',
      'javascript:alert(1)',
      '/dashboard',
      '/settings/subscription',
      '/platformx',
      '/platform-evil',
      '/platform/../settings/users',
      '/platform/login',
      '/platform/login?next=/platform/payments',
      '/platform/change-password',
    ]) {
      expect(safePlatformNext(next), String(next)).toBe('/platform');
    }
  });
});

describe('platform login paths', () => {
  const session = (mustChangePassword: boolean): PlatformSessionResponse => ({
    user: {
      id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d',
      name: 'Team',
      email: 'team@cipherverse.in',
      mustChangePassword,
    },
    expiresAt: '2026-12-16T10:00:00.000Z',
  });

  it('carries a safe next target only', () => {
    expect(platformLoginPath('/platform/due')).toBe('/platform/login?next=%2Fplatform%2Fdue');
    expect(platformLoginPath('/platform')).toBe('/platform/login');
    expect(platformLoginPath('https://evil.example')).toBe('/platform/login');
    expect(
      currentPlatformTarget({ pathname: '/platform/payments', search: '?q=1', hash: '' }),
    ).toBe('/platform/payments?q=1');
    expect(currentPlatformTarget({ pathname: '/sales/invoices', search: '', hash: '' })).toBe(
      '/platform',
    );
  });

  it('after login: change password first while it must be changed', () => {
    expect(afterPlatformLoginPath(session(false), '/platform/due')).toBe('/platform/due');
    expect(afterPlatformLoginPath(session(false), '//evil.example')).toBe('/platform');
    expect(afterPlatformLoginPath(session(true), '/platform/due')).toBe(
      '/platform/change-password?next=%2Fplatform%2Fdue',
    );
    expect(afterPlatformLoginPath(session(true), null)).toBe('/platform/change-password');
  });
});
