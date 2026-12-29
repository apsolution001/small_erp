/** `/platform/billing-settings`: the seller's GST details and the Razorpay state. */
import type { PlatformBillingSettings } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import {
  choose,
  inputValue,
  installBrowser,
  resetSeen,
  seen,
  submit,
  typeInto,
} from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { toBillingSettingsInput, toBillingSettingsValues } from './billing-settings-form';
import { BillingSettingsPage } from './BillingSettingsPage';

vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/components/ui/textarea', async () =>
  (await import('@/components/document/control-test-utils')).mockTextarea(),
);
vi.mock('@/core/options/SearchableSelect', async () =>
  (await import('@/components/document/control-test-utils')).mockSelect(),
);
vi.mock('@/core/forms/FormElement', async (original) =>
  (await import('@/components/document/control-test-utils')).mockFormElement(original),
);

const GET = 'GET /platform/billing-settings';
const PUT = 'PUT /platform/billing-settings';
const SAVED: PlatformBillingSettings = {
  legalName: 'Cipherverse',
  gstin: '27ABCDE1234F1Z5',
  address: '1 Market Road',
  city: 'Pune',
  stateCode: '27',
  pincode: '411001',
  email: 'billing@cipherverse.example',
  sacCode: '998314',
  updatedAt: '2026-12-29T10:00:00.000Z',
};

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

function open(
  settings: PlatformBillingSettings | null,
  razorpayConfigured = true,
  put?: ApiHandler,
) {
  const calls = serveApi({
    [GET]: () => ({ settings, razorpayConfigured }),
    [PUT]: put ?? (() => ({ settings: SAVED, razorpayConfigured })),
  });
  const page = renderClient('/', testSession([]), [
    { path: '/', element: <BillingSettingsPage /> },
  ]);
  return { page, calls };
}

const see = (page: ReturnType<typeof open>['page'], text: string) =>
  vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });

describe('positive cases', () => {
  it('shows the saved details and that Razorpay is connected', async () => {
    const { page } = open(SAVED);
    await see(page, 'Razorpay is connected.');
    expect(inputValue('legalName')).toBe('Cipherverse');
    expect(inputValue('sacCode')).toBe('998314');
    expect(page.text()).toContain('Last saved on');
  });

  it('saves the typed details and confirms it', async () => {
    const { page, calls } = open(null);
    await see(page, 'Seller details');
    typeInto('legalName', 'Cipherverse');
    typeInto('gstin', SAVED.gstin);
    typeInto('address', '1 Market Road');
    typeInto('city', 'Pune');
    choose('stateCode', '27');
    typeInto('pincode', '411001');
    typeInto('email', SAVED.email);
    await submit();
    await see(page, 'Billing settings saved.');
    expect(callsTo(calls, PUT)[0]?.body).toMatchObject({
      legalName: 'Cipherverse',
      stateCode: '27',
      sacCode: '997331',
    });
  });
});

describe('negative cases', () => {
  it('warns that organizations cannot pay online without the server keys', async () => {
    const { page } = open(SAVED, false);
    await see(page, 'Razorpay is not connected');
  });

  it('shows the field the server refused and no success', async () => {
    const message = 'This GSTIN belongs to another state.';
    const { page } = open(SAVED, true, () =>
      Response.json(
        {
          error: {
            code: 'validation_failed',
            message: 'Some fields are not valid.',
            details: { fields: [{ path: 'gstin', message }] },
          },
        },
        { status: 400 },
      ),
    );
    await see(page, 'Seller details');
    await submit();
    await see(page, message);
    expect(seen.inputs.get('gstin')?.['aria-invalid']).toBe(true);
    expect(page.text()).not.toContain('Billing settings saved.');
  });

  it('shows another failure above the form', async () => {
    const { page } = open(SAVED, true, () => refusal(500, 'internal_error', 'Try again later.'));
    await see(page, 'Seller details');
    await submit();
    await see(page, 'Try again later.');
  });
});

describe('edge cases', () => {
  it('says payments cannot be taken until the first save, with the suggested SAC', async () => {
    const { page } = open(null);
    await see(page, 'Not saved yet: no subscription payment can be taken');
    expect(inputValue('sacCode')).toBe('997331');
    expect(inputValue('gstin')).toBe('');
  });

  it('sends an unchosen state as empty text, for the API to refuse', () => {
    expect(toBillingSettingsInput(toBillingSettingsValues(null)).stateCode).toBe('');
  });
});
