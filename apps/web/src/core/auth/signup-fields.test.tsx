/**
 * The emailed-code field and the "Send a new code" countdown, mounted with React's client
 * renderer. Timers are fake, so the countdown is read second by second.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  renderClient,
  unmountPages,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import {
  advance,
  click,
  FAKED_TIMERS,
  inputValue,
  installBrowser,
  resetSeen,
  seen,
  settle,
  typeInto,
} from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { useAppForm } from '../forms/app-form';
import { OtpCodeField } from './OtpCodeField';
import { ResendCodeButton } from './ResendCodeButton';

vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);

function CodeForm() {
  const form = useAppForm({ defaultValues: { otp: '' } });
  return (
    <form.AppForm>
      <form.Form>
        <form.AppField name="otp">{() => <OtpCodeField />}</form.AppField>
      </form.Form>
    </form.AppForm>
  );
}

async function mount(element: React.ReactNode): Promise<ClientPage> {
  const page = renderClient('/', testSession([]), [{ path: '/', element }]);
  await settle();
  return page;
}

async function openCode(): Promise<ClientPage> {
  return mount(<CodeForm />);
}

const label = (page: ClientPage) => page.elements('button')[0]?.textContent;
const disabled = (page: ClientPage) => page.elements('button')[0]?.hasAttribute('disabled');

beforeEach(() => {
  vi.useFakeTimers(FAKED_TIMERS);
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.useRealTimers();
});

describe('positive cases', () => {
  it('asks for a numeric one-time code the browser can fill in', async () => {
    const page = await openCode();
    expect(page.text()).toContain('6-digit code');
    expect(seen.inputs.get('otp')).toMatchObject({
      inputMode: 'numeric',
      autoComplete: 'one-time-code',
      required: true,
    });
  });

  it('counts down second by second and then allows a new code', async () => {
    const onResend = vi.fn();
    const page = await mount(
      <ResendCodeButton resendAt={Date.now() + 60_000} pending={false} onResend={onResend} />,
    );
    expect(label(page)).toBe('Send a new code in 60s');
    expect(disabled(page)).toBe(true);
    await advance(1000);
    expect(label(page)).toBe('Send a new code in 59s');
    await advance(59_000);
    expect(label(page)).toBe('Send a new code');
    expect(disabled(page)).toBe(false);
    click('Send a new code');
    expect(onResend).toHaveBeenCalledTimes(1);
  });
});

describe('negative cases', () => {
  it('keeps only the digits that are typed', async () => {
    await openCode();
    typeInto('otp', 'ab12-c');
    await settle();
    expect(inputValue('otp')).toBe('12');
  });

  it('stays disabled while a new code is being sent', async () => {
    const page = await mount(
      <ResendCodeButton resendAt={Date.now() - 1} pending onResend={vi.fn()} />,
    );
    expect(disabled(page)).toBe(true);
    expect(label(page)).toBe('Send a new code');
  });
});

describe('edge cases', () => {
  it('accepts a pasted code with spaces', async () => {
    await openCode();
    typeInto('otp', ' 123 456 ');
    await settle();
    expect(inputValue('otp')).toBe('123456');
  });

  it('cuts anything after the sixth digit', async () => {
    await openCode();
    typeInto('otp', '123456789');
    await settle();
    expect(inputValue('otp')).toBe('123456');
  });

  it('is enabled at once when the wait is already over', async () => {
    const page = await mount(
      <ResendCodeButton resendAt={Date.now()} pending={false} onResend={vi.fn()} />,
    );
    expect(label(page)).toBe('Send a new code');
    expect(disabled(page)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rounds a part of a second up', async () => {
    const page = await mount(
      <ResendCodeButton resendAt={Date.now() + 1500} pending={false} onResend={vi.fn()} />,
    );
    expect(label(page)).toBe('Send a new code in 2s');
  });
});
