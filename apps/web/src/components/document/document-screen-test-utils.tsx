/**
 * Test helpers for document screen smoke tests (same style as the master screen tests): a page is
 * rendered to HTML with react-dom/server inside a memory router, the query cache pre-filled.
 * Test-only: imported by `*.test.tsx` files, never by the app.
 */
import type { PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { SessionContext } from '@/core/auth/session-context';

export function testSession(permissions: PermissionKey[], isAdmin = false): SessionResponse {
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
    role: {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      name: isAdmin ? 'Admin' : 'Staff',
      isAdmin,
    },
    permissions,
  };
}

/** The page at `url` as HTML (React's text separators removed). */
export function renderPage(
  url: string,
  session: SessionResponse,
  routes: RouteObject[],
  fill?: (client: QueryClient) => void,
): string {
  const queryClient = new QueryClient();
  fill?.(queryClient);
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <SessionContext value={session}>
        <RouterProvider router={router} />
      </SessionContext>
    </QueryClientProvider>,
  );
  return html.replaceAll('<!-- -->', '');
}

/** What a page rendered by `renderPage` shows as text: tags dropped, spaces collapsed. */
export function pageText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Where the link with this accessible name goes; `null` when there is none. */
export function linkHref(html: string, name: string): string | null {
  for (const [, attributes = '', content = ''] of html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)) {
    if (content.replace(/<[^>]*>/g, '').trim() !== name) continue;
    return /href="([^"]*)"/.exec(attributes)?.[1]?.replaceAll('&amp;', '&') ?? null;
  }
  return null;
}
