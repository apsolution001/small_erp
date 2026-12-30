/** Security alerts: the card of the login audit page and the dashboard warning. */
import type { PlatformLoginAuditRow, SecurityAlerts } from '@erp/shared';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import { installBrowser, resetSeen } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { SecurityAlertsBanner } from './SecurityAlertsBanner';
import { SecurityAlertsCard } from './SecurityAlertsCard';

const GET = 'GET /platform/login-audit/alerts';
const LOCKOUT: PlatformLoginAuditRow = {
  id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
  createdAt: '2026-12-30T06:00:00.000Z',
  source: 'organization',
  organization: { id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b', name: 'Asha Traders' },
  user: {
    id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
    name: 'Ravi Kumar',
    email: 'ravi@example.com',
  },
  typedEmail: 'ravi@example.com',
  result: 'locked',
  reason: null,
  reasonLabel: 'Lockout started (too many failed attempts)',
  ip: '10.0.0.7',
  device: null,
};
const QUIET: SecurityAlerts = {
  today: '2026-12-30',
  ips: { total: 0, items: [] },
  lockouts: { total: 0, items: [] },
};
const BUSY: SecurityAlerts = {
  today: '2026-12-30',
  ips: {
    total: 25,
    items: [{ ip: '10.0.0.9', failed: 42, emails: 6, lastAt: '2026-12-30T06:30:00.000Z' }],
  },
  lockouts: { total: 1, items: [LOCKOUT] },
};

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

function open(element: ReactElement, answer: ApiHandler) {
  const calls = serveApi({ [GET]: answer });
  const page = renderClient('/', testSession([]), [{ path: '/', element }]);
  return { calls, page };
}

describe('security alerts card', () => {
  it('lists the addresses and the lockouts, linked to the login audit of the day', async () => {
    const { page } = open(<SecurityAlertsCard />, () => BUSY);
    await vi.waitFor(() => {
      expect(page.text()).toContain('10.0.0.9');
    });
    expect(page.text()).toContain('42');
    expect(page.text()).toContain('Showing 1 of 25.');
    expect(page.text()).toContain('Asha Traders');
    const links = page.elements('a').map((link) => link.getAttribute('href'));
    const day = '/platform/login-audit?from=2026-12-30&to=2026-12-30';
    expect(links).toContain(`${day}&ip=10.0.0.9&result=failed`);
    expect(links).toContain(`${day}&search=ravi%40example.com`);
  });

  it('says so on a quiet day, and shows a failure', async () => {
    const quiet = open(<SecurityAlertsCard />, () => QUIET);
    await vi.waitFor(() => {
      expect(quiet.page.text()).toContain('No security alerts today.');
    });
    unmountPages();
    const failed = open(<SecurityAlertsCard />, () =>
      refusal(403, 'forbidden', 'You cannot see this.'),
    );
    await vi.waitFor(() => {
      expect(failed.page.text()).toContain('You cannot see this.');
    });
  });
});

describe('dashboard warning', () => {
  it('shows the counts when there are alerts', async () => {
    const { page } = open(<SecurityAlertsBanner />, () => BUSY);
    await vi.waitFor(() => {
      expect(page.text()).toContain('failed logins: 25. Lockouts: 1.');
    });
  });

  it('shows nothing on a quiet day', async () => {
    const { calls, page } = open(<SecurityAlertsBanner />, () => QUIET);
    await vi.waitFor(() => {
      expect(callsTo(calls, GET)).toHaveLength(1);
    });
    expect(page.text()).not.toContain('Security alerts');
  });
});
