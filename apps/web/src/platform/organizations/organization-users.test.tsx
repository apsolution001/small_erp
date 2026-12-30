/** Users card of the platform organization page: who gets which action, refusals, the new password. */
import type { OrganizationUser } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import { click, installBrowser, resetSeen } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { OrganizationUsersCard } from './components/OrganizationUsersCard';

const menu = vi.hoisted(() => new Map<string, () => void>());

vi.mock('@/components/ui/alert-dialog', async () =>
  (await import('@/components/document/control-test-utils')).mockAlertDialog(),
);
// Without Radix: the menu is always open, and its items are chosen by their text.
vi.mock('@/components/ui/dropdown-menu', () => {
  const pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    DropdownMenu: pass,
    DropdownMenuTrigger: pass,
    DropdownMenuContent: pass,
    DropdownMenuGroup: pass,
    DropdownMenuItem: ({ children, onSelect }: { children: string; onSelect: () => void }) => {
      menu.set(children, onSelect);
      return <div>{children}</div>;
    },
  };
});

const ORGANIZATION = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const RAVI: OrganizationUser = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  name: 'Ravi Kumar',
  email: 'ravi@example.com',
  mobile: null,
  roleName: 'Staff',
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
};
const url = (action: string) =>
  `POST /platform/organizations/${ORGANIZATION}/users/${RAVI.id}/${action}`;

beforeEach(() => {
  installBrowser();
  resetSeen();
  menu.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

/** Mounts the card and waits until the user's row is there. */
async function open(user: OrganizationUser, handlers: Readonly<Record<string, ApiHandler>> = {}) {
  const calls = serveApi(handlers);
  const page = renderClient('/', testSession([]), [
    {
      path: '/',
      element: <OrganizationUsersCard organizationId={ORGANIZATION} users={[user]} />,
    },
  ]);
  await vi.waitFor(() => {
    expect(page.text()).toContain(user.email);
  });
  return { calls, page };
}

async function choose(page: ClientPage, item: string, title: string) {
  menu.get(item)?.();
  await vi.waitFor(() => {
    expect(page.text()).toContain(title);
  });
}

describe('Users card actions', () => {
  it('offers Deactivate and Log out for an active user, Activate for an inactive one', async () => {
    await open(RAVI);
    expect([...menu.keys()]).toEqual(['Reset password', 'Log out everywhere', 'Deactivate']);
    unmountPages();
    menu.clear();
    await open({ ...RAVI, isActive: false });
    expect([...menu.keys()]).toEqual(['Reset password', 'Activate']);
  });

  it('shows who still has a temporary password', async () => {
    expect((await open(RAVI)).page.text()).not.toContain('Must change password');
    unmountPages();
    expect((await open({ ...RAVI, mustChangePassword: true })).page.text()).toContain(
      'Must change password',
    );
  });

  it('asks before it deactivates, then closes', async () => {
    const { calls, page } = await open(RAVI, { [url('deactivate')]: () => undefined });
    await choose(page, 'Deactivate', 'Deactivate Ravi Kumar?');
    expect(callsTo(calls, url('deactivate'))).toHaveLength(0);
    click('dialog:Deactivate');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain('Deactivate Ravi Kumar?');
    });
    expect(callsTo(calls, url('deactivate'))).toHaveLength(1);
  });

  it('keeps the dialog open with the refusal', async () => {
    const { page } = await open(RAVI, {
      [url('deactivate')]: () => refusal(409, 'not_allowed', 'Ravi Kumar is the last active Admin'),
    });
    await choose(page, 'Deactivate', 'Deactivate Ravi Kumar?');
    click('dialog:Deactivate');
    await vi.waitFor(() => {
      expect(page.text()).toContain('Ravi Kumar is the last active Admin');
    });
    expect(page.text()).toContain('Deactivate Ravi Kumar?');
  });

  it('shows the temporary password after a reset', async () => {
    const { page } = await open(RAVI, {
      [url('reset-password')]: () => ({
        email: RAVI.email,
        temporaryPassword: 'Temp-pass-123456',
      }),
    });
    await choose(page, 'Reset password', 'Reset the password of Ravi Kumar?');
    click('dialog:Reset password');
    await vi.waitFor(() => {
      expect(page.text()).toContain('New password for Ravi Kumar');
    });
    expect(page.text()).toContain('Shown only this once');
  });
});
