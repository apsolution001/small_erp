/**
 * `createDocumentApi`: which cached data is asked for again after each write. `related` is always
 * refreshed by delete, post and cancel, and by create and edit only with `relatedOnSave`. The
 * dashboard's figures follow the same rule, except that deleting a draft leaves them alone.
 */
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { callHook, isStale } from '@/core/api/hook-test-utils';
import { dashboardKeys } from '@/modules/dashboard/dashboard.api';
import { refusal, serveApi } from './client-render-test-utils';
import { createDocumentApi } from './document-api';

const RECORD = { id: '1', number: 'TST-1226-0001' };
const RELATED_KEY = ['other', 'thing', 'detail', '7'];
const UNRELATED_KEY = ['another', 'thing'];
const WIDGET_KEY = dashboardKeys.widget('low-stock-count');
const recordSchema = z.object({ id: z.string(), number: z.string() });

function documentApi(relatedOnSave?: boolean) {
  return createDocumentApi<typeof RECORD, typeof RECORD, { note: string }>({
    path: '/test/documents',
    key: ['test', 'document'],
    recordSchema,
    listSchema: z.object({
      items: z.array(recordSchema),
      total: z.number(),
      page: z.number(),
      pageSize: z.number(),
    }),
    exportFileName: 'documents.xlsx',
    related: [['other', 'thing']],
    relatedOnSave,
  });
}
type TestApi = ReturnType<typeof documentApi>;

const WRITES = {
  create: (api: TestApi, client: QueryClient) =>
    callHook(client, () => api.useCreate()).mutateAsync({ note: 'x' }),
  edit: (api: TestApi, client: QueryClient) =>
    callHook(client, () => api.useUpdate(RECORD.id)).mutateAsync({ note: 'x' }),
  delete: (api: TestApi, client: QueryClient) =>
    callHook(client, () => api.useDelete(RECORD.id)).mutateAsync(),
  post: (api: TestApi, client: QueryClient) =>
    callHook(client, () => api.usePost(RECORD.id)).mutateAsync(),
  cancel: (api: TestApi, client: QueryClient) =>
    callHook(client, () => api.useCancel(RECORD.id)).mutateAsync(),
};

const LIST_QUERY = { page: 1, pageSize: 50 };

function filledClient(api: TestApi): QueryClient {
  const client = new QueryClient();
  client.setQueryData(api.keys.detail(RECORD.id), RECORD);
  client.setQueryData(api.keys.list(LIST_QUERY), { items: [RECORD], total: 1, ...LIST_QUERY });
  client.setQueryData(RELATED_KEY, 'related');
  client.setQueryData(UNRELATED_KEY, 'unrelated');
  client.setQueryData(WIDGET_KEY, 'figures');
  client.setQueryData(dashboardKeys.layout, 'layout');
  return client;
}

function serveDocuments(): void {
  serveApi({
    'POST /test/documents': () => RECORD,
    'PATCH /test/documents/1': () => RECORD,
    'DELETE /test/documents/1': () => undefined,
    'POST /test/documents/1/post': () => ({}),
    'POST /test/documents/1/cancel': () => ({}),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('data related to a document', () => {
  it.each([
    ['create', undefined, false],
    ['edit', undefined, false],
    ['create', true, true],
    ['edit', true, true],
    ['delete', undefined, true],
    ['post', undefined, true],
    ['cancel', undefined, true],
    ['delete', true, true],
    ['post', true, true],
    ['cancel', true, true],
  ] as const)('%s with relatedOnSave = %s: refreshed = %s', async (write, onSave, refreshed) => {
    serveDocuments();
    const api = documentApi(onSave);
    const client = filledClient(api);
    await WRITES[write](api, client);
    expect(isStale(client, RELATED_KEY)).toBe(refreshed);
    expect(isStale(client, UNRELATED_KEY)).toBe(false);
    expect(isStale(client, api.keys.list(LIST_QUERY))).toBe(true);
  });

  it.each([
    ['create', undefined, false],
    ['edit', undefined, false],
    ['create', true, true],
    ['edit', true, true],
    ['delete', undefined, false],
    ['post', undefined, true],
    ['cancel', undefined, true],
  ] as const)(
    '%s with relatedOnSave = %s: dashboard figures refreshed = %s, never the layout',
    async (write, onSave, refreshed) => {
      serveDocuments();
      const api = documentApi(onSave);
      const client = filledClient(api);
      await WRITES[write](api, client);
      expect(isStale(client, WIDGET_KEY)).toBe(refreshed);
      expect(isStale(client, dashboardKeys.layout)).toBe(false);
    },
  );

  it('a refused save refreshes nothing', async () => {
    serveApi({ 'POST /test/documents': () => refusal(409, 'not_allowed', 'Not now.') });
    const api = documentApi(true);
    const client = filledClient(api);
    await expect(WRITES.create(api, client)).rejects.toThrow('Not now.');
    expect(isStale(client, RELATED_KEY)).toBe(false);
    expect(isStale(client, WIDGET_KEY)).toBe(false);
    expect(isStale(client, api.keys.list(LIST_QUERY))).toBe(false);
  });
});
