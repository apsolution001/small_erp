/**
 * Company settings → CRM card without a browser (server render, the stage list pre-filled in the
 * query cache, as in `company-settings.test.tsx`): the stages in pipeline order with kind, lead
 * count and status; the actions only with `masters.company.edit`; Won and Lost rename-only; the
 * first / last open stage cannot move further.
 */
import type { LeadStage, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { leadStageApi } from '@/modules/crm/lead-stage/lead-stage.api';
import { CrmSettingsCard } from './CrmSettingsCard';

function stage(id: string, name: string, overrides: Partial<LeadStage> = {}): LeadStage {
  return {
    id,
    name,
    kind: 'OPEN',
    sortOrder: 1,
    isActive: true,
    isQuotationStage: false,
    leadCount: 0,
    ...overrides,
  };
}

const STAGES: LeadStage[] = [
  stage('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', 'New', { sortOrder: 1, leadCount: 4 }),
  stage('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e', 'Site visit', { sortOrder: 2, isActive: false }),
  stage('3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f', 'Proposal', {
    sortOrder: 3,
    leadCount: 2,
    isQuotationStage: true,
  }),
  stage('4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f8a', 'Won', { kind: 'WON', sortOrder: 4 }),
  stage('5e6f7a8b-9c0d-4e1f-8a2b-4c5d6e7f8a9b', 'Lost', { kind: 'LOST', sortOrder: 5 }),
];

function session(permissions: PermissionKey[], isAdmin = false): SessionResponse {
  return {
    user: {
      id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d',
      name: 'Ravi Kumar',
      email: 'ravi@shop.com',
      mobile: null,
      mustChangePassword: false,
    },
    company: {
      id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
      name: 'Ravi Steel',
      logoUpdatedAt: null,
    },
    role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Role', isAdmin },
    permissions,
  };
}

function render(user: SessionResponse, stages: LeadStage[] | null = STAGES): string {
  const queryClient = new QueryClient();
  if (stages !== null) {
    queryClient.setQueryData(leadStageApi.keys.list, { items: stages });
  }
  const router = createMemoryRouter([{ path: '/', element: <CrmSettingsCard /> }], {
    initialEntries: ['/'],
  });
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <SessionContext value={user}>
        <RouterProvider router={router} />
      </SessionContext>
    </QueryClientProvider>,
  );
  return html.replaceAll('<!-- -->', '');
}

/** The opening tag of the button with this accessible name ('' when there is none). */
function button(html: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`<button[^>]*aria-label="${escaped}"[^>]*>`).exec(html)?.[0] ?? '';
}

describe('Company settings → CRM card', () => {
  it('lists the stages in pipeline order with kind, lead count and status', () => {
    const html = render(session([], true));
    expect(html).toContain('CRM');
    const positions = STAGES.map((row) => html.indexOf(`>${row.name}</td>`));
    expect(positions.every((at) => at >= 0)).toBe(true);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions);
    for (const text of ['Open', 'Won', 'Lost', 'Active', 'Inactive', '>4<', '>2<']) {
      expect(html).toContain(text);
    }
  });

  it('shows every action to an editor: add, rename, move, deactivate / activate', () => {
    const html = render(session(['masters.company.view', 'masters.company.edit']));
    expect(html).toContain('Add stage');
    for (const name of ['New', 'Site visit', 'Proposal', 'Won', 'Lost']) {
      expect(button(html, `Rename ${name}`), name).not.toBe('');
    }
    expect(button(html, 'Deactivate New')).not.toBe('');
    expect(button(html, 'Activate Site visit')).not.toBe('');
    expect(button(html, 'Move Site visit up')).not.toContain('disabled=""');
    expect(button(html, 'Move Site visit down')).not.toContain('disabled=""');
  });

  it('Won and Lost are rename-only; the first open stage cannot go up, the last cannot go down', () => {
    const html = render(session([], true));
    for (const name of ['Won', 'Lost']) {
      expect(button(html, `Move ${name} up`)).toBe('');
      expect(button(html, `Deactivate ${name}`)).toBe('');
      expect(button(html, `Activate ${name}`)).toBe('');
    }
    expect(button(html, 'Move New up')).toContain('disabled=""');
    expect(button(html, 'Move New down')).not.toContain('disabled=""');
    expect(button(html, 'Move Proposal down')).toContain('disabled=""');
  });

  it('a view-only user sees the stages but no action', () => {
    const html = render(session(['masters.company.view']));
    expect(html).toContain('Site visit');
    expect(html).not.toContain('Add stage');
    expect(html).not.toContain('aria-label="Rename');
    expect(html).not.toContain('aria-label="Move');
    expect(html).not.toContain('aria-label="Deactivate');
    expect(html).not.toContain('Actions');
  });

  it('shows loading until the stages arrive', () => {
    expect(render(session([], true), null)).toContain('aria-label="Loading"');
  });
});
