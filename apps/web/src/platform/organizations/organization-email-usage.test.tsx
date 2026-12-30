/** Emails sent card of the platform organization page: per user, per month, and another month. */
import type { EmailUsage } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import { installBrowser } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { OrganizationEmailUsageCard } from './components/OrganizationEmailUsageCard';

const ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const GET = `GET /platform/organizations/${ID}/email-usage`;

const USAGE: EmailUsage = {
  month: '2026-12',
  users: [
    {
      userId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      name: 'Ravi Kumar',
      counts: { INVOICE: 41, PAYMENT_REMINDER: 6, LOW_STOCK_ALERT: 0 },
      total: 47,
    },
    {
      userId: null,
      name: null,
      counts: { INVOICE: 0, PAYMENT_REMINDER: 0, LOW_STOCK_ALERT: 12 },
      total: 12,
    },
  ],
  months: [
    { month: '2026-12', organization: 59, cipherverse: 3 },
    { month: '2026-11', organization: 0, cipherverse: 0 },
  ],
};

beforeEach(() => {
  installBrowser();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

async function open(handler: ApiHandler, text: string) {
  serveApi({ [GET]: handler });
  const page = renderClient('/', testSession([]), [
    { path: '/', element: <OrganizationEmailUsageCard organizationId={ID} /> },
  ]);
  await vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });
  return page;
}

describe('Emails sent card', () => {
  it('shows each sender, the automatic alerts, the total and the months', async () => {
    const page = await open(() => USAGE, 'Ravi Kumar');
    const rows = page.elements('tr').map((row) => row.textContent);
    expect(rows).toContain('Ravi Kumar416047');
    expect(rows).toContain('Automatic001212');
    expect(rows).toContain('All4161259');
    expect(rows).toContain('December 2026593');
  });

  it('says so when no email was sent, and shows a failure', async () => {
    await open(() => ({ ...USAGE, users: [] }), 'No emails in this month.');
    unmountPages();
    await open(() => refusal(404, 'not_found', 'This organization was not found.'), 'not found');
  });
});
