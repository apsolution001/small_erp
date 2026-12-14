import type { SessionResponse } from '@erp/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/api-error';
import { createApiClient } from '../api/client';
import {
  fetchSession,
  replaceSession,
  sessionQueryKey,
  sessionQueryOptions,
  updateSession,
} from './session.api';

const SESSION: SessionResponse = {
  user: {
    id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
    name: 'Ravi',
    email: 'ravi@shop.com',
    mobile: '9876543210',
    mustChangePassword: false,
  },
  company: { id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718', name: 'Ravi Steel', logoUpdatedAt: null },
  role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Admin', isAdmin: true },
  permissions: ['masters.item.view'],
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return jsonResponse(status, { error: { code, message } });
}

function clientAnswering(response: () => Response, calls: string[] = []) {
  return createApiClient({
    baseUrl: 'http://api.test/api',
    validateResponses: true,
    fetch: (input) => {
      calls.push(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(response());
    },
  });
}

describe('fetchSession', () => {
  it('returns the session from GET /auth/session', async () => {
    const calls: string[] = [];
    const client = clientAnswering(() => jsonResponse(200, SESSION), calls);
    await expect(fetchSession(client)).resolves.toEqual(SESSION);
    expect(calls).toEqual(['http://api.test/api/auth/session']);
  });

  it('treats 401 as logged out (null), not as an error', async () => {
    const client = clientAnswering(() =>
      errorResponse(401, 'unauthorized', 'Your session has ended. Log in again.'),
    );
    await expect(fetchSession(client)).resolves.toBeNull();
  });

  it('throws other failures so the guard can offer a retry', async () => {
    const client = clientAnswering(() =>
      errorResponse(500, 'internal_error', 'Something went wrong on our side.'),
    );
    await expect(fetchSession(client)).rejects.toMatchObject({ code: 'internal_error' });

    const offline = createApiClient({
      baseUrl: 'http://api.test/api',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    await expect(fetchSession(offline)).rejects.toBeInstanceOf(ApiError);
  });

  it('rejects a session answer that breaks the contract', async () => {
    const client = clientAnswering(() => jsonResponse(200, { user: { id: 'x' } }));
    await expect(fetchSession(client)).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('session query', () => {
  it('stores null for a 401 without retrying', async () => {
    let requests = 0;
    const client = clientAnswering(() => {
      requests += 1;
      return errorResponse(401, 'unauthorized', 'Your session has ended. Log in again.');
    });
    const queryClient = new QueryClient();
    await expect(queryClient.query(sessionQueryOptions(client))).resolves.toBeNull();
    expect(queryClient.getQueryState(sessionQueryKey)).toMatchObject({
      status: 'success',
      data: null,
    });
    expect(requests).toBe(1);
  });

  it('stores the session when logged in', async () => {
    const queryClient = new QueryClient();
    const client = clientAnswering(() => jsonResponse(200, SESSION));
    await queryClient.query(sessionQueryOptions(client));
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(SESSION);
  });
});

describe('session cache', () => {
  it('replaceSession drops every other cached query and sets the session', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryKey, SESSION);
    queryClient.setQueryData(['masters', 'items'], [{ id: 1 }]);
    queryClient.setQueryData(['auth', 'other'], 'x');

    replaceSession(queryClient, null);

    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(
      queryClient
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey),
    ).toEqual([sessionQueryKey]);
  });

  it('updateSession changes the session and keeps the rest of the cache', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['masters', 'items'], [{ id: 1 }]);
    const changed = { ...SESSION, user: { ...SESSION.user, mustChangePassword: false } };

    updateSession(queryClient, changed);

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(changed);
    expect(queryClient.getQueryData(['masters', 'items'])).toEqual([{ id: 1 }]);
  });
});
