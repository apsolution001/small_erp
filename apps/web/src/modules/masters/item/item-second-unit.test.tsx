/**
 * The second unit on the item form, mounted with React's client renderer and a mocked API: the size
 * is asked only with a second unit, clearing the unit clears its size, and both are always sent.
 * Inputs and dropdowns are stand-ins; a test acts through the props the form gave them.
 */
import type { Item } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type * as ReactRouter from 'react-router';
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
import { BOX, NAIL_ITEM, PCS, SCREW_ITEM } from '@/components/document/line-unit-test-data';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import type { ItemFormValues } from './item-form-values';
import { ItemEditPage } from './ItemFormPage';

interface InputProps {
  name: string;
  onChange: (event: { target: { value: string } }) => void;
}
interface ComboboxProps {
  id: string;
  value: string | null;
  clearable?: boolean;
  onChange: (id: string | null) => void;
}

const seen = vi.hoisted(() => ({
  form: undefined as SubmittableForm | undefined,
  /** The latest props of each input and server-searched dropdown, by field name. */
  inputs: new Map<string, unknown>(),
  comboboxes: new Map<string, unknown>(),
}));

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactRouter>()),
  useNavigate: () => () => Promise.resolve(),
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
vi.mock('@/core/forms/SelectField', () => ({ SelectField: () => null }));
vi.mock('@/core/options/OptionsCombobox', () => ({
  OptionsCombobox: (props: ComboboxProps) => {
    seen.comboboxes.set(props.id, props);
    return null;
  },
}));

const routes: RouteObject[] = [{ path: '/masters/items/:id/edit', element: <ItemEditPage /> }];

function form(): SubmittableForm {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return seen.form;
}
const values = () => form().state.values as ItemFormValues;
function secondUnit(): ComboboxProps {
  const props = seen.comboboxes.get('secondUomId') as ComboboxProps | undefined;
  if (props === undefined) throw new Error('The form has no second unit.');
  return props;
}
function typeSize(value: string): void {
  const props = seen.inputs.get('secondUomFactor') as InputProps | undefined;
  if (props === undefined) throw new Error('The form does not ask for the size.');
  props.onChange({ target: { value } });
}

async function open(
  item: Item,
  save: () => unknown = () => item,
): Promise<{ page: ClientPage; calls: ApiCall[] }> {
  const calls = serveApi({
    [`GET /masters/items/${item.id}`]: () => item,
    [`PATCH /masters/items/${item.id}`]: save,
    'GET /masters/uoms/options': () => ({
      items: [PCS, BOX].map(({ id, code, name }) => ({ id, code, name, isActive: true })),
      truncated: false,
    }),
  });
  const page = renderClient(`/masters/items/${item.id}/edit`, testSession([], true), routes);
  await vi.waitFor(() => {
    expect(page.elements('form')).toHaveLength(1);
  });
  return { page, calls };
}
/** Saves and gives the body sent. */
async function savedBody(calls: ApiCall[], item: Item): Promise<unknown> {
  await submitForm(form());
  const patches = callsTo(calls, `PATCH /masters/items/${item.id}`);
  expect(patches).toHaveLength(1);
  return patches[0]?.body;
}

const QUESTION = '1 BOX = how many PCS?';

beforeEach(() => {
  seen.form = undefined;
  seen.inputs.clear();
  seen.comboboxes.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('second unit on the item form', () => {
  it('asks for the size, naming both units, only once a second unit is chosen', async () => {
    const { page, calls } = await open(SCREW_ITEM);
    expect(page.text()).toContain('Second unit');
    expect(secondUnit()).toMatchObject({ value: null, clearable: true });
    expect(seen.inputs.has('secondUomFactor')).toBe(false);

    secondUnit().onChange(BOX.id);
    await vi.waitFor(() => {
      expect(page.text()).toContain(QUESTION);
    });
    typeSize('12');
    expect(await savedBody(calls, SCREW_ITEM)).toMatchObject({
      secondUomId: BOX.id,
      secondUomFactor: '12',
    });
  });

  it('opens with the saved unit and size, and sends them when something else changes', async () => {
    const { page, calls } = await open(NAIL_ITEM);
    expect(secondUnit().value).toBe(BOX.id);
    expect(seen.inputs.get('secondUomFactor')).toMatchObject({ value: '12' });
    await vi.waitFor(() => {
      expect(page.text()).toContain(QUESTION);
    });
    const name = seen.inputs.get('name') as InputProps;
    name.onChange({ target: { value: 'Wire nail 2 inch' } });
    expect(await savedBody(calls, NAIL_ITEM)).toMatchObject({
      name: 'Wire nail 2 inch',
      secondUomId: BOX.id,
      secondUomFactor: '12',
    });
  });

  it('clearing the unit clears and hides its size, and both are sent as none', async () => {
    const { page, calls } = await open(NAIL_ITEM);
    secondUnit().onChange(null);
    expect(values()).toMatchObject({ secondUomId: '', secondUomFactor: '' });
    await vi.waitFor(() => {
      expect(page.text()).not.toContain('= how many');
    });
    expect(await savedBody(calls, NAIL_ITEM)).toMatchObject({
      secondUomId: null,
      secondUomFactor: null,
    });
  });

  it("shows the server's message about the size under it", async () => {
    const message = 'Enter a size above 0.';
    const { page } = await open(NAIL_ITEM, () =>
      Response.json(
        {
          error: {
            code: 'validation_failed',
            message: 'Check the highlighted fields.',
            details: { fields: [{ path: 'secondUomFactor', message }] },
          },
        },
        { status: 400 },
      ),
    );
    typeSize('0');
    await submitForm(form());
    await vi.waitFor(() => {
      expect(page.text()).toContain(message);
    });
  });
});
