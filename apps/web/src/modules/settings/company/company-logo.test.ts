/**
 * The company logo upload helper with a mocked `fetch`: the request it sends (PUT, FormData field
 * `logo`, same-origin cookies, no hand-made content type), the parsed answer, and every failure as
 * the same `ApiError` the shared client gives; plus the image URL and the cache step.
 */
import {
  DOCUMENT_TYPES,
  documentTypeSchema,
  type CompanySettings,
  type DocumentType,
} from '@erp/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/core/api/api-error';
import { sessionQueryKey } from '@/core/auth/session.api';
import { companySettingsKeys } from './company.api';
import {
  afterCompanyLogoChange,
  companyLogoUrl,
  logoUploadError,
  uploadCompanyLogo,
} from './company-logo.api';

const PREFIXES = Object.fromEntries(
  documentTypeSchema.options.map((type) => [type, DOCUMENT_TYPES[type].defaultPrefix]),
) as Record<DocumentType, string>;

const SAVED: CompanySettings = {
  id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
  name: 'Ravi Steel',
  gstin: null,
  pan: null,
  tan: null,
  address: null,
  city: null,
  stateCode: null,
  pincode: null,
  phone: null,
  email: null,
  documentPrefixes: PREFIXES,
  logoUpdatedAt: '2026-12-09T11:00:00.000Z',
  updatedAt: '2026-12-09T11:00:00.000Z',
};

const RULE = 'Use a PNG, JPEG or WebP image up to 1 MB.';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function logoFile(): File {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'my logo.png', {
    type: 'image/png',
  });
}

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fetchAnswering(answer: () => Response | Promise<Response>, calls: Call[] = []) {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    return Promise.resolve(answer());
  };
}

describe('companyLogoUrl', () => {
  it('is null without a logo', () => {
    expect(companyLogoUrl(null)).toBeNull();
  });

  it('adds the change time, encoded, so a new upload is a new URL', () => {
    expect(companyLogoUrl('2026-12-09T11:00:00.000Z')).toBe(
      '/api/settings/company/logo?v=2026-12-09T11%3A00%3A00.000Z',
    );
    expect(companyLogoUrl('2026-12-09T11:00:00.000+05:30', 'http://api.test/api')).toBe(
      'http://api.test/api/settings/company/logo?v=2026-12-09T11%3A00%3A00.000%2B05%3A30',
    );
  });
});

describe('uploadCompanyLogo', () => {
  it('PUTs the file as FormData field "logo" with same-origin cookies and returns the settings', async () => {
    const calls: Call[] = [];
    const file = logoFile();
    const saved = await uploadCompanyLogo(file, {
      baseUrl: 'http://api.test/api',
      fetch: fetchAnswering(() => jsonResponse(200, SAVED), calls),
    });
    expect(saved).toEqual(SAVED);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe('http://api.test/api/settings/company/logo');
    expect(call?.init?.method).toBe('PUT');
    expect(call?.init?.credentials).toBe('same-origin');
    // The browser sets multipart/form-data with its boundary; a hand-made one would break it.
    expect(call?.init?.headers).toEqual({ accept: 'application/json' });
    const body = call?.init?.body;
    expect(body).toBeInstanceOf(FormData);
    const sent = (body as FormData).get('logo');
    expect(sent).toBeInstanceOf(File);
    expect((sent as File).name).toBe('my logo.png');
    expect((sent as File).size).toBe(4);
  });

  it('turns the server field error into an ApiError, shown under Upload logo', async () => {
    const error = await uploadCompanyLogo(logoFile(), {
      fetch: fetchAnswering(() =>
        jsonResponse(400, {
          error: {
            code: 'validation_failed',
            message: 'Check the highlighted fields.',
            details: { fields: [{ path: 'logo', code: 'invalid_type', message: RULE }] },
          },
        }),
      ),
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: 'validation_failed' });
    expect(logoUploadError(error)).toBe(RULE);
  });

  it('shows the general message for a refusal that is not about the file', async () => {
    const error = await uploadCompanyLogo(logoFile(), {
      fetch: fetchAnswering(() =>
        jsonResponse(403, {
          error: { code: 'forbidden', message: 'You do not have permission to do this.' },
        }),
      ),
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 403, code: 'forbidden' });
    expect(logoUploadError(error)).toBe('You do not have permission to do this.');
  });

  it('a failed fetch is network_error; an abort stays an abort', async () => {
    const offline = await uploadCompanyLogo(logoFile(), {
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    }).catch((caught: unknown) => caught);
    expect(offline).toMatchObject({ status: 0, code: 'network_error' });

    const aborted = await uploadCompanyLogo(logoFile(), {
      fetch: () => Promise.reject(new DOMException('aborted', 'AbortError')),
    }).catch((caught: unknown) => caught);
    expect(aborted).toBeInstanceOf(DOMException);
  });

  it('a 2xx answer that is not the settings contract is invalid_response', async () => {
    const error = await uploadCompanyLogo(logoFile(), {
      fetch: fetchAnswering(() => jsonResponse(200, { ok: true })),
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 200, code: 'invalid_response' });
  });

  it('a non-JSON error page (proxy 413) still becomes an ApiError', async () => {
    const error = await uploadCompanyLogo(logoFile(), {
      fetch: fetchAnswering(() => new Response('<html>413</html>', { status: 413 })),
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 413, code: 'invalid_response' });
    expect(logoUploadError(error)).not.toBe('');
  });
});

describe('after a logo change', () => {
  it('puts the returned settings into the cache', () => {
    const client = new QueryClient();
    client.setQueryData(companySettingsKeys.detail, { ...SAVED, logoUpdatedAt: null });
    afterCompanyLogoChange(client, SAVED);
    expect(client.getQueryData<CompanySettings>(companySettingsKeys.detail)?.logoUpdatedAt).toBe(
      SAVED.logoUpdatedAt,
    );
  });

  it('re-reads the session, so the sidebar shows the new logo', () => {
    const client = new QueryClient();
    client.setQueryData(sessionQueryKey, null);
    afterCompanyLogoChange(client, SAVED);
    expect(client.getQueryState(sessionQueryKey)?.isInvalidated).toBe(true);
  });
});
