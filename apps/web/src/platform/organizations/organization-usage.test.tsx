/** "Usage and health" card of the platform organization page. */
import type { OrganizationDetail } from '@erp/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OrganizationUsageCard } from './components/OrganizationUsageCard';
import { RecordCountsCard } from './components/RecordCountsCard';

const COUNTS = [
  { key: 'customers', label: 'Customers', count: 12, recent: 3 },
  { key: 'items', label: 'Items', count: 40, recent: 0 },
  { key: 'salesInvoices', label: 'Sales invoices', count: 9, recent: 4 },
];

/** The card reads only these three parts of the detail. */
function render(usage: OrganizationDetail['usage']): string {
  const detail = { usage, users: [{}, {}, {}], recordCounts: COUNTS };
  return renderToStaticMarkup(
    <OrganizationUsageCard detail={detail as unknown as OrganizationDetail} />,
  );
}

describe('usage and health card', () => {
  it('shows an organization at risk, its active users and new records', () => {
    const html = render({
      health: 'at_risk',
      lastUsedAt: '2026-12-10T06:00:00.000Z',
      activeUsers: 2,
    });
    expect(html).toContain('>At risk</');
    expect(html).toContain('10 Dec 2026');
    expect(html).toContain('2 of 3');
    expect(html).toContain('<dd>7</dd>');
  });

  it('never used, and no health while suspended or expired', () => {
    const html = render({ health: null, lastUsedAt: null, activeUsers: 0 });
    expect(html).toContain('Never');
    expect(html).toContain('Not checked: suspended or expired');
  });
});

describe('records card', () => {
  it('adds the recent count only when there is one', () => {
    const html = renderToStaticMarkup(<RecordCountsCard counts={COUNTS} />);
    expect(html).toContain('12 (3 in the last 30 days)');
    expect(html).toContain('<dd>40</dd>');
  });
});
