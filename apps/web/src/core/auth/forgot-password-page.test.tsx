/** `/forgot-password` with a mocked API: email → emailed code → new password → login page. */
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
  click,
  inputValue,
  installBrowser,
  resetSeen,
  submit,
  typeInto,
} from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { ForgotPasswordPage } from './ForgotPasswordPage';
import { LoginPage } from './LoginPage';

vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/core/forms/FormElement', async (original) =>
  (await import('@/components/document/control-test-utils')).mockFormElement(original),
);

const TOKEN = 'a'.repeat(43);
const PASSWORD = 'Very-Secret-Pass-1';
const START = 'POST /auth/password-reset/start';
const RESEND = 'POST /auth/password-reset/resend';
const VERIFY = 'POST /auth/password-reset/verify';
const COMPLETE = 'POST /auth/password-reset/complete';
const EXPIRED = 'This password reset has expired. Start again.';

const started = (resendAfterSeconds = 60) => ({
  token: TOKEN,
  email: 'ravi@shop.com',
  otpExpiresAt: '2027-01-15T10:00:00.000Z',
  resendAfterSeconds,
});

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

function open(handlers: Record<string, ApiHandler> = {}, url = '/forgot-password') {
  const calls = serveApi({
    [START]: () => started(),
    [VERIFY]: () => ({ verified: true }),
    [COMPLETE]: () => new Response(null, { status: 204 }),
    ...handlers,
  });
  const page = renderClient(url, testSession([]), [
    { path: '/forgot-password', element: <ForgotPasswordPage /> },
    { path: '/login', element: <LoginPage /> },
  ]);
  return { page, calls };
}

const see = (page: ClientPage, text: string) =>
  vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });

async function toCodeStep(page: ClientPage) {
  await see(page, 'Step 1 of 3');
  typeInto('email', 'ravi@shop.com');
  await submit();
  await see(page, 'Step 2 of 3');
}

async function toPasswordStep(page: ClientPage) {
  await toCodeStep(page);
  typeInto('otp', '123456');
  await submit();
  await see(page, 'Step 3 of 3');
}

describe('positive cases', () => {
  it('goes through the three steps and says on the login page that it worked', async () => {
    const { page, calls } = open();
    await toPasswordStep(page);
    typeInto('newPassword', PASSWORD);
    await submit();
    await see(page, 'Password changed. Log in.');
    expect(callsTo(calls, START)[0]?.body).toEqual({ email: 'ravi@shop.com' });
    expect(callsTo(calls, VERIFY)[0]?.body).toEqual({ token: TOKEN, otp: '123456' });
    expect(callsTo(calls, COMPLETE)[0]?.body).toEqual({ token: TOKEN, newPassword: PASSWORD });
  });

  it('never claims that the email has an account', async () => {
    const { page } = open();
    await toCodeStep(page);
    expect(page.text()).toContain('If ravi@shop.com has an account, we sent a code to it.');
  });

  it('sends a new code and starts the wait again', async () => {
    const { page, calls } = open({ [START]: () => started(0), [RESEND]: () => started(60) });
    await toCodeStep(page);
    click('Send a new code');
    await see(page, 'Send a new code in ');
    expect(callsTo(calls, RESEND)[0]?.body).toEqual({ token: TOKEN });
  });

  it('is linked from the login page, which keeps the page to return to', async () => {
    const { page } = open({}, '/login?next=%2Fitems');
    await see(page, 'Forgot password?');
    expect(page.linkHref('Forgot password?')).toBe('/forgot-password?next=%2Fitems');
    expect(page.text()).not.toContain('Password changed.');
  });
});

describe('negative cases', () => {
  it('stays on step 2 and shows a wrong code', async () => {
    const message = 'This code is wrong or has expired. Check it or send a new one.';
    const { page } = open({ [VERIFY]: () => refusal(422, 'otp_invalid', message) });
    await toCodeStep(page);
    typeInto('otp', '000000');
    await submit();
    await see(page, message);
    expect(page.text()).toContain('Step 2 of 3');
  });

  it('stays on step 1 when too many codes were asked', async () => {
    const message = 'Too many codes were asked for this email. Try again in an hour.';
    const { page } = open({ [START]: () => refusal(429, 'rate_limited', message) });
    await see(page, 'Step 1 of 3');
    typeInto('email', 'ravi@shop.com');
    await submit();
    await see(page, message);
    expect(page.text()).toContain('Step 1 of 3');
  });
});

describe('edge cases', () => {
  it.each([
    ['the code step', VERIFY],
    ['the password step', COMPLETE],
  ])('returns to step 1 with the email when %s finds it expired', async (_name, request) => {
    const { page } = open({ [request]: () => refusal(410, 'password_reset_expired', EXPIRED) });
    await toCodeStep(page);
    typeInto('otp', '123456');
    await submit();
    if (request === COMPLETE) {
      await see(page, 'Step 3 of 3');
      typeInto('newPassword', PASSWORD);
      await submit();
    }
    await see(page, EXPIRED);
    expect(page.text()).toContain('Step 1 of 3');
    expect(inputValue('email')).toBe('ravi@shop.com');
  });

  it('goes back to step 1 without a message when the email is changed', async () => {
    const { page } = open();
    await toCodeStep(page);
    click('Change email');
    await see(page, 'Step 1 of 3');
    expect(page.text()).not.toContain(EXPIRED);
  });
});
