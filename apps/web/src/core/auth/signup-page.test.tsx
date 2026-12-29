/**
 * `/signup` end to end with a mocked API: details → emailed code → organization → session.
 * Also a refresh, an expired sign-up and the server's refusals.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import {
  choose,
  click,
  inputValue,
  installBrowser,
  resetSeen,
  seen,
  submit,
  typeInto,
} from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { sessionQueryKey } from './session.api';
import { SignupPage } from './SignupPage';

vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/core/options/SearchableSelect', async () =>
  (await import('@/components/document/control-test-utils')).mockSelect(),
);
vi.mock('@/core/forms/FormElement', async (original) =>
  (await import('@/components/document/control-test-utils')).mockFormElement(original),
);

const KEY = 'small-erp:signup';
const TOKEN = 'a'.repeat(43);
const PASSWORD = 'Very-Secret-Pass-1';
const START = 'POST /auth/signup/start';
const RESEND = 'POST /auth/signup/resend';
const VERIFY = 'POST /auth/signup/verify';
const COMPLETE = 'POST /auth/signup/complete';
const EXPIRED = 'This sign-up has expired. Start again.';

const started = (resendAfterSeconds = 60) => ({
  token: TOKEN,
  email: 'ravi@shop.com',
  otpExpiresAt: '2027-01-15T10:00:00.000Z',
  resendAfterSeconds,
});
const session = testSession([], true);

let browser: ReturnType<typeof installBrowser>;
let writes: string[];
beforeEach(() => {
  browser = installBrowser();
  writes = [];
  const setItem = browser.sessionStorage.setItem.bind(browser.sessionStorage);
  browser.sessionStorage.setItem = (key, value) => {
    writes.push(value);
    setItem(key, value);
  };
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

function open(handlers: Record<string, ApiHandler> = {}) {
  const calls = serveApi({
    [START]: () => started(),
    [VERIFY]: () => ({ verified: true }),
    [COMPLETE]: () => Response.json(session, { status: 201 }),
    ...handlers,
  });
  const page = renderClient('/signup', testSession([]), [
    { path: '/signup', element: <SignupPage /> },
  ]);
  return { page, calls };
}

const see = (page: ClientPage, text: string) =>
  vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });

async function fillDetails(page: ClientPage) {
  await see(page, 'Step 1 of 3');
  typeInto('name', 'Ravi Kumar');
  typeInto('email', 'ravi@shop.com');
  typeInto('mobile', '9876543210');
  typeInto('password', PASSWORD);
  await submit();
}

async function toCodeStep(page: ClientPage) {
  await fillDetails(page);
  await see(page, 'Step 2 of 3');
}

async function toOrganizationStep(page: ClientPage) {
  await toCodeStep(page);
  typeInto('otp', '123456');
  await submit();
  await see(page, 'Step 3 of 3');
}

function fillOrganization() {
  typeInto('companyName', 'Ravi Steel');
  choose('businessType', 'TRADER');
  choose('stateCode', '27');
}

/** A sign-up left in this tab, as an earlier page view saved it. */
function leftOver(verified: boolean, startedAt = Date.now()) {
  browser.sessionStorage.setItem(
    KEY,
    JSON.stringify({
      details: { name: 'Ravi Kumar', email: 'ravi@shop.com', mobile: '9876543210' },
      token: TOKEN,
      sentTo: 'ravi@shop.com',
      resendAt: 0,
      startedAt,
      verified,
    }),
  );
}

describe('positive cases', () => {
  it('goes through the three steps, creates the session and clears the saved progress', async () => {
    const { page, calls } = open();
    await toOrganizationStep(page);
    fillOrganization();
    await submit();

    await vi.waitFor(() => {
      expect(page.client.getQueryData(sessionQueryKey)).toMatchObject({ user: session.user });
    });
    expect(callsTo(calls, START)[0]?.body).toEqual({
      name: 'Ravi Kumar',
      email: 'ravi@shop.com',
      mobile: '9876543210',
      password: PASSWORD,
    });
    expect(callsTo(calls, VERIFY)[0]?.body).toEqual({ token: TOKEN, otp: '123456' });
    expect(callsTo(calls, COMPLETE)[0]?.body).toEqual({
      token: TOKEN,
      companyName: 'Ravi Steel',
      businessType: 'TRADER',
      stateCode: '27',
      gstin: '',
      warehouses: ['Main Warehouse'],
    });
    expect(browser.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('continues on the code step after a refresh', async () => {
    leftOver(false);
    const { page } = open();
    await see(page, 'Step 2 of 3');
    expect(page.text()).toContain('We sent a code to ravi@shop.com.');
  });

  it('continues on the organization step after a refresh when the email is verified', async () => {
    leftOver(true);
    const { page } = open();
    await see(page, 'Step 3 of 3');
  });

  it('adds a second warehouse, sends both, and can remove it again', async () => {
    const { page, calls } = open();
    await toOrganizationStep(page);
    fillOrganization();

    click('Add a second warehouse');
    await see(page, 'Second warehouse name');
    click('Remove the second warehouse');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain('Second warehouse name');
    });

    click('Add a second warehouse');
    await see(page, 'Second warehouse name');
    typeInto('warehouses[1]', 'Yard');
    await submit();
    await vi.waitFor(() => {
      expect(callsTo(calls, COMPLETE)).toHaveLength(1);
    });
    expect(callsTo(calls, COMPLETE)[0]?.body).toMatchObject({
      warehouses: ['Main Warehouse', 'Yard'],
    });
  });

  it('sends a new code and starts the wait again', async () => {
    const { page, calls } = open({ [START]: () => started(0), [RESEND]: () => started(60) });
    await toCodeStep(page);
    click('Send a new code');
    await see(page, 'Send a new code in ');
    expect(callsTo(calls, RESEND)[0]?.body).toEqual({ token: TOKEN });
  });
});

describe('negative cases', () => {
  it('never writes the password to sessionStorage, on any step', async () => {
    const { page } = open();
    await toOrganizationStep(page);
    expect(writes.length).toBeGreaterThanOrEqual(2);
    expect(writes.join()).not.toContain(PASSWORD);
    expect(writes.join().toLowerCase()).not.toContain('password');
  });

  it('stays on step 1 and shows a taken email under the email field', async () => {
    const message = 'An account with this email already exists. Log in instead.';
    const { page } = open({ [START]: () => refusal(409, 'email_taken', message) });
    await fillDetails(page);
    await see(page, message);
    expect(page.text()).toContain('Step 1 of 3');
    expect(writes).toEqual([]);
  });

  it('stays on step 2 and shows a wrong code', async () => {
    const message = 'This code is wrong or has expired. Check it or send a new one.';
    const { page } = open({ [VERIFY]: () => refusal(422, 'otp_invalid', message) });
    await toCodeStep(page);
    typeInto('otp', '000000');
    await submit();
    await see(page, message);
    expect(page.text()).toContain('Step 2 of 3');
  });

  it('shows a refused resend that has no retryAfterSeconds', async () => {
    const message = 'We already sent 5 codes for this sign-up. Start the sign-up again.';
    const { page } = open({
      [START]: () => started(0),
      [RESEND]: () => refusal(429, 'rate_limited', message),
    });
    await toCodeStep(page);
    click('Send a new code');
    await see(page, message);
    expect(page.text()).toContain('Step 2 of 3');
  });

  it('shows the same warehouse name under the second warehouse', async () => {
    const message = 'Use a different name for the second warehouse.';
    const { page } = open({
      [COMPLETE]: () =>
        Response.json(
          {
            error: {
              code: 'validation_failed',
              message: 'Some fields are not valid.',
              details: { fields: [{ path: 'warehouses.1', message }] },
            },
          },
          { status: 400 },
        ),
    });
    await toOrganizationStep(page);
    fillOrganization();
    click('Add a second warehouse');
    await see(page, 'Second warehouse name');
    typeInto('warehouses[1]', 'Main Warehouse');
    await submit();
    await see(page, message);
    expect(page.text()).toContain('Step 3 of 3');
    expect(inputValue('warehouses[1]')).toBe('Main Warehouse');
    expect(seen.inputs.get('warehouses[1]')?.['aria-invalid']).toBe(true);
  });
});

describe('edge cases', () => {
  it.each([
    ['the code step', VERIFY],
    ['the organization step', COMPLETE],
  ])('returns to step 1 with the details when %s finds it expired', async (_name, request) => {
    const { page } = open({ [request]: () => refusal(410, 'signup_expired', EXPIRED) });
    await toCodeStep(page);
    typeInto('otp', '123456');
    await submit();
    if (request === COMPLETE) {
      await see(page, 'Step 3 of 3');
      fillOrganization();
      await submit();
    }
    await see(page, EXPIRED);
    expect(page.text()).toContain('Step 1 of 3');
    expect(inputValue('email')).toBe('ravi@shop.com');
    expect(inputValue('password')).toBe('');
    expect(browser.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('returns to step 1 when a resend finds it expired', async () => {
    const { page } = open({
      [START]: () => started(0),
      [RESEND]: () => refusal(410, 'signup_expired', EXPIRED),
    });
    await toCodeStep(page);
    click('Send a new code');
    await see(page, EXPIRED);
    expect(page.text()).toContain('Step 1 of 3');
  });

  it('says so when the saved sign-up is older than a day', async () => {
    leftOver(true, Date.now() - 25 * 60 * 60 * 1000);
    const { page } = open();
    await see(page, EXPIRED);
    expect(page.text()).toContain('Step 1 of 3');
  });

  it('goes back to step 1 without a message when the email is changed', async () => {
    const { page } = open();
    await toCodeStep(page);
    click('Change email');
    await see(page, 'Step 1 of 3');
    expect(page.text()).not.toContain(EXPIRED);
    expect(inputValue('name')).toBe('Ravi Kumar');
    expect(browser.sessionStorage.getItem(KEY)).toBeNull();
  });
});
