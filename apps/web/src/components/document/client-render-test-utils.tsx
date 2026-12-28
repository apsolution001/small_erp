/**
 * Test helpers for pages that change after their first render: `renderClient` mounts a page with
 * React's client renderer (effects and fetches run), `serveApi` stands in for the API. Tests that
 * only look at the first render use `renderPage` (`document-screen-test-utils.tsx`).
 *
 * Mock the components that need a real browser (Radix popovers and switches, the lines editor) and
 * act through the props the page gave them, then wait with `vi.waitFor`.
 * Test-only: imported by `*.test.tsx` files, never by the app.
 */
import type { SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { MiniDocument, type MiniElement } from './mini-dom-test-utils';

const miniDocument = new MiniDocument();

export interface ClientPage {
  readonly client: QueryClient;
  /** Everything the page shows as text. */
  readonly text: () => string;
  /** The elements with this tag name, in page order. */
  readonly elements: (tag: string) => MiniElement[];
  /** Where the link with this text goes; `null` when there is none. */
  readonly linkHref: (name: string) => string | null;
  /** True while a page skeleton is shown. */
  readonly isLoading: () => boolean;
}

const mounted: (() => void)[] = [];

/** Mounts the page at `url`. Call `unmountPages` in `afterEach`. */
export function renderClient(
  url: string,
  session: SessionResponse,
  routes: RouteObject[],
  fill?: (client: QueryClient) => void,
): ClientPage {
  // React reads `window.event`; Radix uses the globals `getComputedStyle` and `ResizeObserver`. Set
  // here, after the imports, and left for the rest of the file.
  if (typeof window === 'undefined') {
    const { defaultView } = miniDocument;
    Object.assign(globalThis, {
      window: defaultView,
      getComputedStyle: defaultView.getComputedStyle,
      ResizeObserver: defaultView.ResizeObserver,
    });
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fill?.(client);
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  const container = miniDocument.createElement('div');
  const root = createRoot(container as unknown as Element);
  root.render(
    <QueryClientProvider client={client}>
      <SessionContext value={session}>
        <RouterProvider router={router} />
      </SessionContext>
    </QueryClientProvider>,
  );
  mounted.push(() => {
    root.unmount();
    client.clear();
  });

  const elements = (tag: string) =>
    container.descendants().filter((element) => element.nodeName.toLowerCase() === tag);
  return {
    client,
    text: () => container.textContent,
    elements,
    linkHref: (name) =>
      elements('a')
        .find((link) => link.textContent.trim() === name)
        ?.getAttribute('href') ?? null,
    isLoading: () =>
      container.descendants().some((element) => element.getAttribute('aria-label') === 'Loading'),
  };
}

/** Unmounts every page of the test. */
export function unmountPages(): void {
  for (const unmount of mounted.splice(0)) unmount();
}

export interface ApiCall {
  readonly method: string;
  /** Path below `/api`, without the query string. */
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly body: unknown;
}

/** What the API answers: a body (200), `undefined` (204) or a whole `Response`; may be a promise. */
export type ApiHandler = (call: ApiCall) => unknown;

/** An API refusal. */
export function refusal(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

/**
 * Replaces `fetch`: `{ 'PUT /settings/company/sales-posting': ({ body }) => body }`. Any other
 * request answers 404. Returns the requests made. Undo with `vi.unstubAllGlobals()`.
 */
export function serveApi(handlers: Readonly<Record<string, ApiHandler>>): ApiCall[] {
  const calls: ApiCall[] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit): Promise<Response> => {
    const url = new URL(input, 'http://localhost');
    const call: ApiCall = {
      method: init.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, ''),
      query: Object.fromEntries(url.searchParams),
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    calls.push(call);
    const handler = handlers[`${call.method} ${call.path}`];
    if (handler === undefined) return refusal(404, 'not_found', 'Not found.');
    const answer = await handler(call);
    if (answer instanceof Response) return answer;
    return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer);
  });
  return calls;
}

/** The requests with this method and path. */
export function callsTo(calls: readonly ApiCall[], request: string): ApiCall[] {
  return calls.filter((call) => `${call.method} ${call.path}` === request);
}
