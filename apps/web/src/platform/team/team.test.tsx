/** Team screens: no actions on your own row, a confirmed action, and adding a member. */
import type { TeamMember } from '@erp/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import {
  click,
  installBrowser,
  resetSeen,
  submit,
  typeInto,
} from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { PlatformSessionContext } from '../auth/platform-session-context';
import { AddTeamMemberPage } from './AddTeamMemberPage';
import { TeamMemberMenu } from './TeamMemberMenu';

const menu = vi.hoisted(() => new Map<string, () => void>());

vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/core/forms/FormElement', async (original) =>
  (await import('@/components/document/control-test-utils')).mockFormElement(original),
);
vi.mock('@/components/ui/alert-dialog', async () =>
  (await import('@/components/document/control-test-utils')).mockAlertDialog(),
);
// Without Radix: the menu is always open, and its items are chosen by their text.
vi.mock('@/components/ui/dropdown-menu', () => {
  const pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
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

const ME = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const ASHA: TeamMember = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  name: 'Asha Patel',
  email: 'asha@example.com',
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
  createdAt: '2026-12-30T10:00:00.000Z',
};
const ADD = 'POST /platform/team';
const LOGOUT = `POST /platform/team/${ASHA.id}/logout`;

beforeEach(() => {
  installBrowser();
  resetSeen();
  menu.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

function open(element: ReactNode, handlers: Readonly<Record<string, ApiHandler>> = {}) {
  const calls = serveApi(handlers);
  const session = {
    user: { id: ME, name: 'Boss', email: 'boss@example.com', mustChangePassword: false },
    expiresAt: '2026-12-30T22:00:00.000Z',
  };
  const page = renderClient('/', testSession([]), [
    {
      path: '/',
      element: <PlatformSessionContext value={session}>{element}</PlatformSessionContext>,
    },
  ]);
  return { calls, page };
}

describe('team member actions', () => {
  it('shows "You" and no actions on your own row', async () => {
    const { page } = open(<TeamMemberMenu member={{ ...ASHA, id: ME }} />);
    await vi.waitFor(() => {
      expect(page.text()).toBe('You');
    });
    expect(menu.size).toBe(0);
  });

  it('asks before it logs a member out, and says nothing about seats', async () => {
    const { calls, page } = open(<TeamMemberMenu member={ASHA} />, { [LOGOUT]: () => undefined });
    await vi.waitFor(() => {
      expect([...menu.keys()]).toEqual(['Reset password', 'Log out everywhere', 'Deactivate']);
    });
    menu.get('Deactivate')?.();
    await vi.waitFor(() => {
      expect(page.text()).toContain('Deactivate Asha Patel?');
    });
    expect(page.text()).not.toContain('seat');
    menu.get('Log out everywhere')?.();
    await vi.waitFor(() => {
      expect(page.text()).toContain('Log Asha Patel out everywhere?');
    });
    expect(callsTo(calls, LOGOUT)).toHaveLength(0);
    click('dialog:Log out everywhere');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain('Log Asha Patel out everywhere?');
    });
    expect(callsTo(calls, LOGOUT)).toHaveLength(1);
  });
});

describe('add team member', () => {
  async function fill(handler: ApiHandler) {
    const opened = open(<AddTeamMemberPage />, { [ADD]: handler });
    await vi.waitFor(() => {
      expect(opened.page.text()).toContain('Their login.');
    });
    typeInto('name', 'Asha Patel');
    typeInto('email', 'asha@example.com');
    await submit();
    return opened;
  }

  it('sends the name and email, then shows the temporary password once', async () => {
    const { calls, page } = await fill(() => ({
      email: ASHA.email,
      temporaryPassword: 'Temp-pass-123456',
    }));
    await vi.waitFor(() => {
      expect(page.text()).toContain('Team member added');
    });
    expect(callsTo(calls, ADD).map((call) => call.body)).toEqual([
      { name: 'Asha Patel', email: 'asha@example.com' },
    ]);
    expect(page.text()).toContain('Shown only this once');
  });

  it('keeps the form and shows the refusal for an email already in the team', async () => {
    const { page } = await fill(() =>
      refusal(409, 'email_taken', 'A team member with this email already exists.'),
    );
    await vi.waitFor(() => {
      expect(page.text()).toContain('A team member with this email already exists.');
    });
    expect(page.text()).not.toContain('Team member added');
  });
});
