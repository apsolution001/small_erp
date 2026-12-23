/**
 * Item form as the user works in it, mounted with React's client renderer and a mocked API: the tax
 * type sets the GST rate, an old rate is offered only to the item that has it, the HSN reminder,
 * and a barcode scanner's Enter.
 *
 * Inputs and dropdowns need a real browser, so plain stand-ins take their place; a test acts
 * through the props the form gave them and reads the values from the form.
 */
import type { Item } from '@erp/shared';
import type { KeyboardEvent, ReactNode } from 'react';
import type * as ReactRouter from 'react-router';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  renderClient,
  serveApi,
  unmountPages,
  type ApiCall,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import type { ItemFormValues } from './item-form-values';
import { PLAIN_ITEM } from './item-test-data';
import { ItemCreatePage, ItemEditPage } from './ItemFormPage';

interface InputProps {
  name: string;
  'aria-describedby'?: string;
  onChange: (event: { target: { value: string } }) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}
interface SelectProps {
  name: string;
  value: string;
  disabled?: boolean;
  onValueChange: (value: string) => void;
  children: ReactNode;
}

const seen = vi.hoisted(() => ({
  navigate: vi.fn(),
  form: undefined as SubmittableForm | undefined,
  /** The latest props of each input and dropdown, by field name. */
  inputs: new Map<string, unknown>(),
  selects: new Map<string, unknown>(),
}));

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactRouter>()),
  useNavigate: () => seen.navigate,
}));

vi.mock('@/core/forms/FormElement', async (importOriginal) => {
  const actual = await importOriginal<typeof FormElementModule>();
  const { createElement } = await import('react');
  const { useFormContext } = await import('@/core/forms/form-context');
  return {
    FormElement: (props: Parameters<typeof actual.FormElement>[0]) => {
      seen.form = useFormContext();
      return createElement(actual.FormElement, props);
    },
  };
});

vi.mock('@/components/ui/input', () => ({
  Input: (props: InputProps) => {
    seen.inputs.set(props.name, props);
    return null;
  },
}));

/** A dropdown as a plain list of its options, `<ul id="gstRate-options">`. */
vi.mock('@/components/ui/select', async () => {
  const { createElement } = await import('react');
  return {
    Select: (props: SelectProps) => {
      seen.selects.set(props.name, props);
      return createElement('ul', { id: `${props.name}-options` }, props.children);
    },
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: ReactNode }) => children,
    SelectItem: ({ children }: { children: ReactNode }) => createElement('li', null, children),
  };
});

vi.mock('@/core/options/OptionsCombobox', () => ({ OptionsCombobox: () => null }));

const routes: RouteObject[] = [
  { path: '/masters/items/new', element: <ItemCreatePage /> },
  { path: '/masters/items/:id/edit', element: <ItemEditPage /> },
];
const REMINDER = 'HSN code is empty. GST invoices need it.';

function form(): SubmittableForm {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return seen.form;
}
const values = () => form().state.values as ItemFormValues;

function input(name: string): InputProps {
  const props = seen.inputs.get(name) as InputProps | undefined;
  if (props === undefined) throw new Error(`The form has no input "${name}".`);
  return props;
}
function select(name: string): SelectProps {
  const props = seen.selects.get(name) as SelectProps | undefined;
  if (props === undefined) throw new Error(`The form has no dropdown "${name}".`);
  return props;
}
const type = (name: string, value: string) => {
  input(name).onChange({ target: { value } });
};

function optionsOf(page: ClientPage, name: string): string[] {
  const list = page
    .elements('ul')
    .find((element) => element.getAttribute('id') === `${name}-options`);
  return list?.childNodes.map((option) => option.textContent) ?? [];
}

async function open(url: string, handlers: Parameters<typeof serveApi>[0]): Promise<Opened> {
  const calls = serveApi(handlers);
  const page = renderClient(url, testSession([], true), routes);
  await vi.waitFor(() => {
    expect(page.elements('form')).toHaveLength(1);
  });
  return { page, calls };
}
interface Opened {
  page: ClientPage;
  calls: ApiCall[];
}

const openNew = (handlers: Parameters<typeof serveApi>[0] = {}) =>
  open('/masters/items/new', {
    'GET /masters/items/next-code': () => ({ code: 'ITEM-0003' }),
    ...handlers,
  });
const openEdit = (item: Item) =>
  open(`/masters/items/${item.id}/edit`, {
    [`GET /masters/items/${item.id}`]: () => item,
    [`PATCH /masters/items/${item.id}`]: () => item,
  });

beforeEach(() => {
  seen.navigate.mockReset();
  seen.form = undefined;
  seen.inputs.clear();
  seen.selects.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('tax type and GST rate', () => {
  it('a type without GST sets 0% and locks it; back on Taxable the rate must be chosen', async () => {
    const { page } = await openNew();
    expect(values()).toMatchObject({ taxType: 'TAXABLE', gstRate: '' });
    expect(select('gstRate').disabled).toBe(false);

    select('gstRate').onValueChange('18');
    select('taxType').onValueChange('EXEMPT');
    await vi.waitFor(() => {
      expect(select('gstRate')).toMatchObject({ value: '0', disabled: true });
    });
    expect(values()).toMatchObject({ taxType: 'EXEMPT', gstRate: '0' });
    expect(page.text()).toContain('Always 0% because the tax type is Exempt.');

    select('taxType').onValueChange('TAXABLE');
    await vi.waitFor(() => {
      expect(select('gstRate')).toMatchObject({ value: '', disabled: false });
    });
    expect(values().gstRate).toBe('');
    expect(page.text()).not.toContain('Always 0%');
  });

  it("the server's message about the old rate goes away when the tax type replaces the rate", async () => {
    const message = 'The 12% and 28% GST rates ended on 22 September 2025.';
    const { page } = await openNew({
      'POST /masters/items': () =>
        Response.json(
          {
            error: {
              code: 'validation_failed',
              message: 'Check the highlighted fields.',
              details: { fields: [{ path: 'gstRate', code: 'gst_rate_ended', message }] },
            },
          },
          { status: 400 },
        ),
    });
    await submitForm(form());
    await vi.waitFor(() => {
      expect(page.text()).toContain(message);
    });
    select('taxType').onValueChange('NIL_RATED');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain(message);
    });
    expect(seen.navigate).not.toHaveBeenCalled();
  });

  it('a new item, and one with a current rate, are not offered 12% or 28%', async () => {
    const current = ['0%', '5%', '18%', '40%'];
    expect(optionsOf((await openNew()).page, 'gstRate')).toEqual(current);
    unmountPages();
    expect(optionsOf((await openEdit(PLAIN_ITEM)).page, 'gstRate')).toEqual(current);
  });

  it('an item saved with an old rate opens with it and can be saved unchanged', async () => {
    const item: Item = { ...PLAIN_ITEM, gstRate: 28 };
    const { page, calls } = await openEdit(item);
    expect(select('gstRate').value).toBe('28');
    expect(optionsOf(page, 'gstRate')).toEqual(['0%', '5%', '18%', '28% (old rate)', '40%']);
    await submitForm(form());
    const [patch] = callsTo(calls, `PATCH /masters/items/${item.id}`);
    expect(patch?.body).toMatchObject({ gstRate: '28', taxType: 'TAXABLE' });
  });
});

describe('HSN reminder', () => {
  it('shows while a taxable item has no HSN code, and is read with the field', async () => {
    const { page } = await openNew();
    expect(page.text()).toContain(REMINDER);
    expect(input('hsnCode')['aria-describedby']?.split(' ')).toContain('hsnCode-reminder');

    type('hsnCode', '7208');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain(REMINDER);
    });
    expect(input('hsnCode')['aria-describedby']?.split(' ')).not.toContain('hsnCode-reminder');

    type('hsnCode', ' ');
    await vi.waitFor(() => {
      expect(page.text()).toContain(REMINDER);
    });
    select('taxType').onValueChange('NON_GST');
    await vi.waitFor(() => {
      expect(page.text()).not.toContain(REMINDER);
    });
  });

  it('never blocks saving', async () => {
    const { page, calls } = await openEdit(PLAIN_ITEM);
    expect(page.text()).toContain(REMINDER);
    await submitForm(form());
    expect(callsTo(calls, `PATCH /masters/items/${PLAIN_ITEM.id}`)).toHaveLength(1);
    expect(seen.navigate).toHaveBeenCalledWith(`/masters/items/${PLAIN_ITEM.id}`, {
      replace: true,
    });
  });
});

describe('Enter', () => {
  /** True when the field stops the browser from submitting the form on this key. */
  function stops(name: string, key: string): boolean {
    const preventDefault = vi.fn();
    input(name).onKeyDown?.({ key, preventDefault } as unknown as KeyboardEvent);
    return preventDefault.mock.calls.length > 0;
  }

  it('in Barcode does not submit (a scanner ends with Enter); in other fields it does', async () => {
    await openNew();
    expect(stops('barcode', 'Enter')).toBe(true);
    // Other keys still type into the field.
    expect(stops('barcode', '8')).toBe(false);
    expect(stops('barcode', 'Tab')).toBe(false);
    expect(stops('name', 'Enter')).toBe(false);
    expect(stops('partNumber', 'Enter')).toBe(false);
  });
});
