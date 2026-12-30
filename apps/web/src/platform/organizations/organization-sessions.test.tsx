/** "Logged in now" card of the platform organization page: online or last active, and Log out. */
import type { OrganizationSession } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import { click, installBrowser, resetSeen } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { OrganizationSessionsCard } from './components/OrganizationSessionsCard';

vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/components/ui/alert-dialog', async () =>
  (await import('@/components/document/control-test-utils')).mockAlertDialog(),
);

const ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const GET = `GET /platform/organizations/${ID}/sessions`;
const RAVI: OrganizationSession = {
  id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
  userId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  name: 'Ravi Kumar',
  email: 'ravi@example.com',
  device: 'Chrome on Windows · desktop',
  ip: '10.0.0.1',
  loggedInAt: '2026-12-30T04:00:00.000Z',
  lastSeenAt: '2026-12-30T06:00:00.000Z',
  online: true,
};
const LOGOUT = `POST /platform/organizations/${ID}/users/${RAVI.userId}/logout`;

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

async function open(handlers: Readonly<Record<string, ApiHandler>>, text: string) {
  const calls = serveApi(handlers);
  const page = renderClient('/', testSession([]), [
    { path: '/', element: <OrganizationSessionsCard organizationId={ID} /> },
  ]);
  await vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });
  return { calls, page };
}

describe('Logged in now card', () => {
  it('marks who is online and counts them', async () => {
    const away = { ...RAVI, id: ID, userId: ID, name: 'Asha Patel', device: null, online: false };
    const { page } = await open({ [GET]: () => ({ items: [RAVI, away] }) }, 'Ravi Kumar');
    expect(page.text()).toContain('1 online of 2 logged in');
    const rows = page.elements('tr').map((row) => row.textContent);
    expect(rows.find((row) => row.includes('Ravi Kumar'))).toContain('Online');
    const other = rows.find((row) => row.includes('Asha Patel'));
    expect(other).not.toContain('Online');
    expect(other).toContain('Unknown');
  });

  it('says so when nobody is logged in, and shows a failure', async () => {
    await open({ [GET]: () => ({ items: [] }) }, 'Nobody is logged in.');
    unmountPages();
    await open({ [GET]: () => refusal(404, 'not_found', 'Organization not found.') }, 'not found');
  });

  it('logs a user out after a confirmation, and the row goes away', async () => {
    let items = [RAVI];
    const { calls, page } = await open(
      {
        [GET]: () => ({ items }),
        [LOGOUT]: () => {
          items = [];
          return undefined;
        },
      },
      'Ravi Kumar',
    );
    click('Log out');
    await vi.waitFor(() => {
      expect(page.text()).toContain('Log Ravi Kumar out?');
    });
    expect(callsTo(calls, LOGOUT)).toHaveLength(0);
    click('dialog:Log out');
    await vi.waitFor(() => {
      expect(page.text()).toContain('Nobody is logged in.');
    });
    expect(callsTo(calls, LOGOUT)).toHaveLength(1);
  });
});
