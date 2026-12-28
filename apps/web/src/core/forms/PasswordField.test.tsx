/**
 * The password field with its show / hide button, mounted in a real app form with React's client
 * renderer. The real input and button are rendered; a test types and clicks through the props the
 * field gave them, because the test DOM dispatches no events. A `TextField` in the same form is the
 * reference for the label, autofill and server error wiring.
 */
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  renderClient,
  unmountPages,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import type * as ButtonModule from '@/components/ui/button';
import type * as InputModule from '@/components/ui/input';
import { useAppForm } from './app-form';
import { applyServerFieldErrors } from './field-errors';
import type * as FormElementModule from './FormElement';
import type { SubmittableForm } from './submit-form';

type InputProps = ComponentProps<'input'>;
type ButtonProps = ComponentProps<'button'>;

const seen = vi.hoisted(() => ({
  form: undefined as SubmittableForm | undefined,
  /** The latest props of each input, by field name. */
  inputs: new Map<string, unknown>(),
  /** The latest props of the form's only button. */
  button: undefined as ButtonProps | undefined,
}));

vi.mock('@/components/ui/input', async (importOriginal) => {
  const actual = await importOriginal<typeof InputModule>();
  const { createElement } = await import('react');
  return {
    Input: (props: InputProps) => {
      seen.inputs.set(props.name ?? '', props);
      return createElement(actual.Input, props);
    },
  };
});
vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof ButtonModule>();
  const { createElement } = await import('react');
  return {
    ...actual,
    Button: (props: ButtonProps) => {
      seen.button = props;
      return createElement(actual.Button, props);
    },
  };
});
vi.mock('./FormElement', async (importOriginal) => {
  const actual = await importOriginal<typeof FormElementModule>();
  const { createElement } = await import('react');
  const { useFormContext } = await import('./form-context');
  return {
    FormElement: (props: Parameters<typeof actual.FormElement>[0]) => {
      seen.form = useFormContext();
      return createElement(actual.FormElement, props);
    },
  };
});

function TestForm() {
  const form = useAppForm({ defaultValues: { email: '', password: '' } });
  return (
    <form.AppForm>
      <form.Form>
        <form.AppField name="email">
          {(field) => <field.TextField label="Email" autoComplete="email" required />}
        </form.AppField>
        <form.AppField name="password">
          {(field) => (
            <field.PasswordField label="Password" autoComplete="current-password" required />
          )}
        </form.AppField>
      </form.Form>
    </form.AppForm>
  );
}

async function openForm(): Promise<ClientPage> {
  const page = renderClient('/', testSession([]), [{ path: '/', element: <TestForm /> }]);
  await vi.waitFor(() => {
    expect(page.elements('input')).toHaveLength(2);
  });
  return page;
}

function form(): SubmittableForm {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return seen.form;
}
function input(name: string): InputProps {
  const props = seen.inputs.get(name) as InputProps | undefined;
  if (props === undefined) throw new Error(`The form has no input "${name}".`);
  return props;
}
function type(name: string, value: string): void {
  input(name).onChange?.({ target: { value } } as Parameters<
    NonNullable<InputProps['onChange']>
  >[0]);
}
function clickButton(): void {
  const onClick = seen.button?.onClick;
  if (onClick === undefined) throw new Error('The button does nothing.');
  onClick({} as Parameters<NonNullable<ButtonProps['onClick']>>[0]);
}
/** An attribute of the only button on the page. */
function buttonAttribute(page: ClientPage, name: string): string | null | undefined {
  const buttons = page.elements('button');
  expect(buttons).toHaveLength(1);
  return buttons[0]?.getAttribute(name);
}

beforeEach(() => {
  seen.form = undefined;
  seen.inputs.clear();
  seen.button = undefined;
});
afterEach(unmountPages);

describe('PasswordField: show / hide', () => {
  it('hides the password by default', async () => {
    const page = await openForm();
    expect(input('password').type).toBe('password');
    expect(buttonAttribute(page, 'aria-label')).toBe('Show password');
  });

  it('a click shows it, a second click hides it, and the typed value stays', async () => {
    const page = await openForm();
    type('password', 'Secret 123');
    await vi.waitFor(() => {
      expect(input('password')).toMatchObject({ type: 'password', value: 'Secret 123' });
    });

    clickButton();
    await vi.waitFor(() => {
      expect(buttonAttribute(page, 'aria-label')).toBe('Hide password');
    });
    expect(input('password')).toMatchObject({ type: 'text', value: 'Secret 123' });

    clickButton();
    await vi.waitFor(() => {
      expect(buttonAttribute(page, 'aria-label')).toBe('Show password');
    });
    expect(input('password')).toMatchObject({ type: 'password', value: 'Secret 123' });
    expect(form().state.values).toEqual({ email: '', password: 'Secret 123' });
  });

  it('the button is type="button" in both states, so it never submits the form', async () => {
    const page = await openForm();
    expect(buttonAttribute(page, 'type')).toBe('button');
    clickButton();
    await vi.waitFor(() => {
      expect(buttonAttribute(page, 'aria-label')).toBe('Hide password');
    });
    expect(buttonAttribute(page, 'type')).toBe('button');
  });
});

describe('PasswordField: wired like TextField', () => {
  const FIELDS = [
    ['email', 'Email', 'email'],
    ['password', 'Password', 'current-password'],
  ] as const;

  it.each(FIELDS)('%s: label, name, autocomplete and required', async (name, label, autofill) => {
    const page = await openForm();
    const labels = page.elements('label').filter((element) => element.textContent === label);
    expect(labels.map((element) => element.getAttribute('for'))).toEqual([name]);
    expect(input(name)).toMatchObject({ id: name, name, autoComplete: autofill, required: true });
    expect(input(name)['aria-invalid']).toBeUndefined();
    expect(input(name)['aria-describedby']).toBeUndefined();
  });

  it.each(FIELDS)('%s: a server error marks the input until its value changes', async (name) => {
    const page = await openForm();
    applyServerFieldErrors(form(), { [name]: 'Not accepted.' });
    await vi.waitFor(() => {
      expect(page.text()).toContain('Not accepted.');
    });
    expect(input(name)).toMatchObject({
      'aria-invalid': true,
      'aria-describedby': `${name}-error`,
    });
    const message = page
      .elements('div')
      .find((element) => element.getAttribute('id') === `${name}-error`);
    expect(message?.textContent).toBe('Not accepted.');

    type(name, 'x');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain('Not accepted.');
    });
    expect(input(name)['aria-invalid']).toBeUndefined();
  });
});
