import { uomSchema, type SessionResponse } from '@erp/shared';
import { MutationObserver, QueryObserver, type QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiClient } from '../api/client';
import { replaceSession, sessionQueryKey, sessionQueryOptions } from './session.api';
import { createAppQueryClient, sessionIdentity } from './session-sync';

const USER_A = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const USER_B = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const COMPANY_1 = '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718';
const COMPANY_2 = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';

function session(userId: string, companyId: string, mustChangePassword = false): SessionResponse {
  return {
    user: { id: userId, name: 'Ravi', email: 'ravi@shop.com', mobile: null, mustChangePassword },
    company: { id: companyId, name: 'Ravi Steel', logoUpdatedAt: null },
    role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Admin', isAdmin: true },
    permissions: [],
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const errorResponse = (status: number, code: string) =>
  jsonResponse(status, { error: { code, message: 'x' } });

/** An API client whose every answer comes from `answer` (by URL path). */
function clientAnswering(answer: (path: string) => Response) {
  return createApiClient({
    baseUrl: 'http://api.test/api',
    validateResponses: true,
    fetch: (input) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(answer(url.pathname));
    },
  });
}

const cachedKeys = (queryClient: QueryClient) =>
  queryClient
    .getQueryCache()
    .getAll()
    .map((query) => query.queryKey);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let unsubscribers: (() => void)[] = [];
afterEach(() => {
  for (const unsubscribe of unsubscribers) unsubscribe();
  unsubscribers = [];
});

describe('sessionIdentity', () => {
  it('is user + company, null when logged out, undefined while unknown', () => {
    expect(sessionIdentity(session(USER_A, COMPANY_1))).toBe(`${USER_A}:${COMPANY_1}`);
    expect(sessionIdentity(null)).toBeNull();
    expect(sessionIdentity(undefined)).toBeUndefined();
  });
});

describe('cache cleared on identity change', () => {
  it('keeps the cache when the first session arrives and when the same user is refetched', () => {
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(['masters', 'uom', 'list'], { rows: 1 });
    queryClient.setQueryData(sessionQueryKey, session(USER_A, COMPANY_1));
    queryClient.setQueryData(sessionQueryKey, session(USER_A, COMPANY_1, false));
    expect(queryClient.getQueryData(['masters', 'uom', 'list'])).toEqual({ rows: 1 });
  });

  it.each([
    ['another user', session(USER_B, COMPANY_1)],
    ['another company', session(USER_A, COMPANY_2)],
    ['logged out (null)', null],
  ])('drops every other query when the session becomes %s', (_label, next) => {
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(sessionQueryKey, session(USER_A, COMPANY_1));
    queryClient.setQueryData(['masters', 'uom', 'list'], { rows: 1 });
    queryClient.setQueryData(['system', 'health'], { ok: true });

    queryClient.setQueryData(sessionQueryKey, next);

    expect(cachedKeys(queryClient)).toEqual([sessionQueryKey]);
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(next);
  });

  it('notices a change made in another tab: the session refetch answers another user', async () => {
    let current = session(USER_A, COMPANY_1);
    const client = clientAnswering(() => jsonResponse(200, current));
    const queryClient = createAppQueryClient();
    await queryClient.query(sessionQueryOptions(client));
    queryClient.setQueryData(['masters', 'uom', 'list'], { company: 1 });

    current = session(USER_B, COMPANY_2);
    await queryClient.refetchQueries({ queryKey: sessionQueryKey });

    expect(cachedKeys(queryClient)).toEqual([sessionQueryKey]);
  });

  it('notices a logout in another tab: the session refetch answers 401', async () => {
    let loggedIn = true;
    const client = clientAnswering(() =>
      loggedIn ? jsonResponse(200, session(USER_A, COMPANY_1)) : errorResponse(401, 'unauthorized'),
    );
    const queryClient = createAppQueryClient();
    await queryClient.query(sessionQueryOptions(client));
    queryClient.setQueryData(['masters', 'uom', 'list'], { company: 1 });

    loggedIn = false;
    await queryClient.refetchQueries({ queryKey: sessionQueryKey });

    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(cachedKeys(queryClient)).toEqual([sessionQueryKey]);
  });

  it('refetches a list still on screen for the new user instead of keeping old rows', async () => {
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(sessionQueryKey, session(USER_A, COMPANY_1));
    let fetches = 0;
    const observer = new QueryObserver(queryClient, {
      queryKey: ['masters', 'uom', 'list'],
      queryFn: () => {
        fetches += 1;
        return Promise.resolve({ fetch: fetches });
      },
      staleTime: Infinity,
    });
    unsubscribers.push(observer.subscribe(() => undefined));
    await flush();
    expect(fetches).toBe(1);

    queryClient.setQueryData(sessionQueryKey, session(USER_B, COMPANY_2));
    // Reset at once: the old company's rows are gone before the new answer arrives.
    expect(queryClient.getQueryData(['masters', 'uom', 'list'])).toBeUndefined();
    await flush();
    expect(fetches).toBe(2);
    expect(queryClient.getQueryData(['masters', 'uom', 'list'])).toEqual({ fetch: 2 });
  });

  it('works together with replaceSession (this tab logs in as someone else)', () => {
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(sessionQueryKey, session(USER_A, COMPANY_1));
    queryClient.setQueryData(['masters', 'uom', 'list'], { rows: 1 });
    replaceSession(queryClient, session(USER_B, COMPANY_1));
    expect(cachedKeys(queryClient)).toEqual([sessionQueryKey]);
  });
});

describe('global auth error handling', () => {
  const uomPath = '/masters/uoms/0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';

  it('a query answered 401 unauthorized logs out (session null) and clears the cache', async () => {
    const client = clientAnswering(() => errorResponse(401, 'unauthorized'));
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(sessionQueryKey, session(USER_A, COMPANY_1));
    queryClient.setQueryData(['masters', 'item', 'list'], { rows: 1 });

    await expect(
      queryClient.query({
        queryKey: ['masters', 'uom', 'detail'],
        queryFn: () => client.get(uomPath, uomSchema),
      }),
    ).rejects.toMatchObject({ code: 'unauthorized' });

    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(cachedKeys(queryClient)).toEqual([sessionQueryKey]);
  });

  it('a mutation answered 401 unauthorized logs out too', async () => {
    const client = clientAnswering(() => errorResponse(401, 'unauthorized'));
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(sessionQueryKey, session(USER_A, COMPANY_1));

    const save = new MutationObserver(queryClient, {
      mutationFn: () => client.post('/masters/uoms', uomSchema, { code: 'KG' }),
    });
    await expect(save.mutate()).rejects.toMatchObject({ code: 'unauthorized' });

    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
  });

  it('password_change_required refetches the session (the guard then opens change password)', async () => {
    let sessionRequests = 0;
    const client = clientAnswering((path) => {
      if (path === '/api/auth/session') {
        sessionRequests += 1;
        return jsonResponse(200, session(USER_A, COMPANY_1, sessionRequests > 1));
      }
      return errorResponse(403, 'password_change_required');
    });
    const queryClient = createAppQueryClient();
    const sessionObserver = new QueryObserver(queryClient, {
      ...sessionQueryOptions(client),
      staleTime: Infinity,
    });
    unsubscribers.push(sessionObserver.subscribe(() => undefined));
    await flush();
    expect(sessionRequests).toBe(1);

    await expect(
      queryClient.query({
        queryKey: ['masters', 'uom', 'detail'],
        queryFn: () => client.get(uomPath, uomSchema),
      }),
    ).rejects.toMatchObject({ code: 'password_change_required' });
    await flush();

    expect(sessionRequests).toBe(2);
    expect(
      queryClient.getQueryData<SessionResponse>(sessionQueryKey)?.user.mustChangePassword,
    ).toBe(true);
  });

  it('other errors leave the session alone', async () => {
    const client = clientAnswering(() => errorResponse(403, 'forbidden'));
    const queryClient = createAppQueryClient();
    const current = session(USER_A, COMPANY_1);
    queryClient.setQueryData(sessionQueryKey, current);

    await expect(
      queryClient.query({
        queryKey: ['masters', 'uom', 'detail'],
        queryFn: () => client.get(uomPath, uomSchema),
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(current);
  });
});
