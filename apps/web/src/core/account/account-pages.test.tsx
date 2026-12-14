/**
 * My profile and Security pages: the signed-in user's details (read-only), the change-password
 * form, last login and the one signed-in device.
 */
import type { MyProfile, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SessionContext } from '../auth/session-context';
import { myProfileQueryKey } from './account.api';
import { describeDevice } from './device';
import { ProfilePage } from './ProfilePage';
import { SecurityPage } from './SecurityPage';

const SESSION: SessionResponse = {
  user: {
    id: '1e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
    name: 'Ravi Kumar',
    email: 'ravi@example.com',
    mobile: '9876543210',
    mustChangePassword: false,
  },
  company: { id: '2e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b', name: 'Ravi Steel', logoUpdatedAt: null },
  role: { id: '3e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b', name: 'Staff', isAdmin: false },
  permissions: [],
};

const PROFILE: MyProfile = {
  name: 'Ravi Kumar',
  email: 'ravi@example.com',
  mobile: '9876543210',
  roleName: 'Staff',
  companyName: 'Ravi Steel',
  lastLoginAt: '2026-12-14T10:05:00.000Z',
  signedInDevice: {
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36',
    ipAddress: '10.1.2.3',
  },
};

function render(page: ReactNode, profile: MyProfile | null = PROFILE): string {
  const queryClient = new QueryClient();
  if (profile !== null) queryClient.setQueryData(myProfileQueryKey, profile);
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <SessionContext value={SESSION}>{page}</SessionContext>
    </QueryClientProvider>,
  );
}

describe('ProfilePage', () => {
  it('shows name, email, mobile, role, company and last login, with nothing to edit', () => {
    const html = render(<ProfilePage />);
    for (const text of ['My profile', 'Ravi Kumar', 'ravi@example.com', '9876543210', 'Staff']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('Ravi Steel');
    expect(html).toContain('Last login');
    expect(html).toContain('14 Dec 2026');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<form');
  });

  it('shows a dash for a missing mobile', () => {
    const html = render(<ProfilePage />, { ...PROFILE, mobile: null });
    expect(html).toContain('>Mobile</dt><dd>—</dd>');
  });

  it('shows the loading state until the profile arrives', () => {
    expect(render(<ProfilePage />, null)).toContain('aria-label="Loading"');
  });
});

describe('SecurityPage', () => {
  it('has the change-password form and the sign-in details', () => {
    const html = render(<SecurityPage />);
    expect(html).toContain('Security');
    expect(html).toContain('Current password');
    expect(html).toContain('New password');
    expect(html).toContain('Change password');
    expect(html).toContain('one device at a time');
    expect(html).toContain('Chrome on Windows');
    expect(html).toContain('10.1.2.3');
    expect(html).toContain('14 Dec 2026');
  });

  it('keeps the password form while the sign-in details load', () => {
    const html = render(<SecurityPage />, null);
    expect(html).toContain('Current password');
    expect(html).toContain('aria-label="Loading"');
  });
});

describe('describeDevice', () => {
  it.each([
    [PROFILE.signedInDevice.userAgent, 'Chrome on Windows'],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36 Edg/143.0',
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      'Safari on iOS',
    ],
    ['Mozilla/5.0 (Linux; Android 15) Firefox/140.0', 'Firefox on Android'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Firefox/140.0', 'Firefox on macOS'],
    ['curl/8.0', 'Unknown browser'],
    [null, 'Unknown browser'],
    ['', 'Unknown browser'],
  ])('%s → %s', (userAgent, expected) => {
    expect(describeDevice(userAgent)).toBe(expected);
  });
});
