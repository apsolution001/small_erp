/** Team activity page: the rows, the filters of the URL, and the member picker's source. */
import type { PlatformActivityRow } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  renderClient,
  serveApi,
  unmountPages,
} from '@/components/document/client-render-test-utils';
import { installBrowser, resetSeen } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { teamMemberOptionsSource } from './activity.api';
import { ActivityPage } from './ActivityPage';

// The pickers have their own tests; here only the list matters.
vi.mock('@/components/document/DocumentListFilters', () => ({ UrlFilterCombobox: () => null }));
vi.mock('@/components/data-table/DataTableColumnsMenu', () => ({
  DataTableColumnsMenu: () => null,
}));
vi.mock('@/modules/crm/lead/ListFilterSelect', () => ({ ListFilterSelect: () => null }));

const GET = 'GET /platform/activity';
const TEAM = 'GET /platform/team';
const ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const ROW: PlatformActivityRow = {
  id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
  createdAt: '2026-12-30T06:00:00.000Z',
  member: { id: ID, name: 'Asha Patel' },
  summary: 'Suspended: Unpaid',
  organization: { id: ID, name: 'Ravi Steel Works' },
  outcome: 'success',
  ip: '10.0.0.7',
};
const SYSTEM: PlatformActivityRow = {
  ...ROW,
  id: '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b',
  member: null,
  summary: 'Test email to a@b.co failed: Login refused.',
  organization: null,
  outcome: 'failed',
};

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('team activity page', () => {
  it('shows who did what, linked to the organization', async () => {
    serveApi({ [GET]: () => ({ items: [ROW, SYSTEM], total: 2, page: 1, pageSize: 50 }) });
    const page = renderClient('/', testSession([]), [{ path: '/', element: <ActivityPage /> }]);
    await vi.waitFor(() => {
      expect(page.text()).toContain('Suspended: Unpaid');
    });
    const rows = page.elements('tr').map((row) => row.textContent);
    expect(rows.find((row) => row.includes('Suspended'))).toContain('Asha Patel');
    const system = rows.find((row) => row.includes('Test email'));
    expect(system).toContain('System');
    expect(system).toContain('Failed');
    const links = page.elements('a').map((link) => link.getAttribute('href'));
    expect(links).toContain(`/platform/organizations/${ID}`);
  });
});

describe('team member picker', () => {
  it('keeps the chosen member when the search does not match them', async () => {
    const member = (id: string, name: string, isActive: boolean) => ({
      id,
      name,
      email: 'x@example.com',
      isActive,
      mustChangePassword: false,
      lastLoginAt: null,
      createdAt: '2026-12-30T10:00:00.000Z',
    });
    const asha = member(ID, 'Asha Patel', false);
    const bala = member(ROW.id, 'Bala Rao', true);
    let answers = [[bala], [asha, bala]];
    serveApi({
      [TEAM]: () => {
        const [items = [], ...rest] = answers;
        answers = rest;
        return { items, total: items.length, page: 1, pageSize: 50 };
      },
    });
    const options = await teamMemberOptionsSource.fetch(
      { q: 'bala', include: ID },
      new AbortController().signal,
    );
    expect(options.items.map((item) => item.name)).toEqual(['Asha Patel', 'Bala Rao']);
    expect(options.items[0]?.isActive).toBe(false);
  });
});
