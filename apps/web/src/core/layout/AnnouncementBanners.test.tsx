/**
 * The announcement banners, rendered to HTML (no DOM library) from a pre-filled query cache: one
 * Alert per announcement in the order the API sent (newest first), title and message as escaped
 * text (never HTML), the What's new link on Update banners only, a close button on every banner,
 * and nothing at all when there is no announcement.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import type { MyAnnouncement } from '@erp/shared';
import { myAnnouncementKeys } from '../announcements/announcements.api';
import { AnnouncementBanners } from './AnnouncementBanners';

function announcement(overrides: Partial<MyAnnouncement>): MyAnnouncement {
  return {
    id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
    title: 'Planned maintenance',
    message: 'The app is down on Sunday 2–3 AM.',
    type: 'MAINTENANCE',
    startsAt: '2026-12-16T04:00:00.000Z',
    endsAt: null,
    ...overrides,
  };
}

function render(items: MyAnnouncement[] | undefined): string {
  const queryClient = new QueryClient();
  if (items !== undefined) queryClient.setQueryData(myAnnouncementKeys.active, { items });
  const router = createMemoryRouter([{ path: '/', element: <AnnouncementBanners /> }]);
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return html.replaceAll('<!-- -->', '');
}

describe('AnnouncementBanners', () => {
  it('shows nothing while loading or when there is no announcement', () => {
    expect(render(undefined)).not.toContain('role="alert"');
    expect(render([])).not.toContain('role="alert"');
  });

  it('stacks one alert per announcement in the order received, each closable', () => {
    const html = render([
      announcement({ id: '11111111-1111-4111-8111-111111111111', title: 'First' }),
      announcement({ id: '22222222-2222-4222-8222-222222222222', title: 'Second', type: 'INFO' }),
    ]);
    expect(html.match(/role="alert"/g)).toHaveLength(2);
    expect(html.indexOf('First')).toBeLessThan(html.indexOf('Second'));
    expect(html).toContain('aria-label="Close &quot;First&quot;"');
    expect(html).toContain('aria-label="Close &quot;Second&quot;"');
  });

  it('renders the title and message as text, never as HTML', () => {
    const html = render([
      announcement({ title: '<b>Bold</b>', message: '<img src=x onerror=alert(1)>' }),
    ]);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Bold</b>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt;');
  });

  it("links Update banners to What's new, and only those", () => {
    expect(render([announcement({ type: 'UPDATE' })])).toContain('href="/whats-new"');
    expect(render([announcement({ type: 'WARNING' })])).not.toContain('href="/whats-new"');
  });
});
