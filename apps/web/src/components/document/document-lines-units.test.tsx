/**
 * Choosing the unit of a line in `DocumentLinesEditor`, mounted with React's client renderer: when
 * there is a choice, the notes under quantity and rate, what happens to the rate, the server's
 * message on the unit, and the minimum order hint in boxes.
 *
 * Inputs and dropdowns need a real browser, so plain stand-ins take their place; a test acts
 * through the props the editor gave them and reads the values from the form.
 */
import type { Item } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/core/api/api-error';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors, type ServerErrorForm } from '@/core/forms/field-errors';
import type { SelectOption } from '@/core/forms/select-options';
import { itemApi } from '@/modules/masters/item/item.api';
import { renderClient, serveApi, unmountPages, type ClientPage } from './client-render-test-utils';
import { documentFormErrors } from './document-errors';
import { emptyPricedLine, LINE_FIELDS, type PricedLineValues } from './document-lines';
import { testSession } from './document-screen-test-utils';
import { DocumentLinesEditor, type DocumentLinesEditorProps } from './DocumentLinesEditor';
import { BOX, NAIL, NAIL_ITEM, SCREW_ITEM } from './line-unit-test-data';

interface InputProps {
  name: string;
  'aria-describedby'?: string;
  onChange: (event: { target: { value: string } }) => void;
}
interface SelectProps {
  id: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  invalid?: boolean;
  describedBy?: string;
  'aria-label'?: string;
}
interface ComboboxProps {
  id: string;
  onChange: (id: string | null) => void;
}

const seen = vi.hoisted(() => ({
  form: undefined as ServerErrorForm | undefined,
  /** The latest props of each control, by field name. */
  inputs: new Map<string, InputProps>(),
  selects: new Map<string, SelectProps>(),
  comboboxes: new Map<string, ComboboxProps>(),
}));

vi.mock('@/components/ui/input', () => ({
  Input: (props: InputProps) => {
    seen.inputs.set(props.name, props);
    return null;
  },
}));
/** A dropdown as its trigger and a plain list of its options, `<ul id="lines[0].uomId-options">`. */
vi.mock('@/core/options/SearchableSelect', async () => {
  const { createElement, Fragment } = await import('react');
  return {
    SearchableSelect: (props: SelectProps) => {
      seen.selects.set(props.name, props);
      return createElement(
        Fragment,
        null,
        createElement('button', {
          type: 'button',
          id: props.id,
          'aria-label': props['aria-label'],
          'aria-invalid': props.invalid === true ? true : undefined,
          'aria-describedby': props.describedBy,
        }),
        createElement(
          'ul',
          { id: `${props.name}-options` },
          props.options.map((option) => createElement('li', { key: option.value }, option.label)),
        ),
      );
    },
  };
});
vi.mock('@/core/options/OptionsCombobox', () => ({
  OptionsCombobox: (props: ComboboxProps) => {
    seen.comboboxes.set(props.id, props);
    return null;
  },
}));

const QTY = 'lines[0].qty';
const UNIT = 'lines[0].uomId';
const RATE = 'lines[0].rate';
/** The main unit as the dropdown's value. */
const MAIN = 'main';

type EditorProps = Partial<DocumentLinesEditorProps<PricedLineValues>>;

function remember(form: ServerErrorForm): void {
  seen.form = form;
}
function Editor({ line, ...props }: EditorProps & { line: PricedLineValues }) {
  const form = useAppForm({ defaultValues: { lines: [line] } });
  remember(form);
  return (
    <form.AppField name="lines" mode="array">
      {() => <DocumentLinesEditor mode="priced" newLine={emptyPricedLine} {...props} />}
    </form.AppField>
  );
}

function form(): ServerErrorForm {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return seen.form;
}
function line(): PricedLineValues {
  const [first] = (form().state.values as { lines: PricedLineValues[] }).lines;
  if (first === undefined) throw new Error('The form has no line.');
  return first;
}
function propsOf<T>(map: ReadonlyMap<string, T>, name: string): T {
  const props = map.get(name);
  if (props === undefined) throw new Error(`The editor has no control "${name}".`);
  return props;
}

/** Second units on purchase and sales documents, nothing known from other lines. */
const UNITS = {};
/** Two boxes at 100.00 per box, a rate the form filled in. */
const TWO_BOX_LINE: PricedLineValues = {
  itemId: NAIL.id,
  qty: '2',
  uomId: BOX.id,
  rate: '100.00',
  rateBasis: { rate: '100.00', uomFactor: '12.000' },
  discountPct: '0',
  gstRate: '18',
};
const PIECES_LINE: PricedLineValues = {
  ...TWO_BOX_LINE,
  uomId: null,
  rate: '10.00',
  rateBasis: { rate: '10.00', uomFactor: '1' },
};

async function open(
  startLine: PricedLineValues,
  props: EditorProps = { units: UNITS },
  item: Item = NAIL_ITEM,
): Promise<ClientPage> {
  serveApi({
    [`GET /masters/items/${item.id}`]: () => item,
    [`GET /masters/items/${SCREW_ITEM.id}`]: () => SCREW_ITEM,
  });
  const page = renderClient(
    '/',
    testSession(['masters.item.view']),
    [{ path: '/', element: <Editor line={startLine} {...props} /> }],
    (client) => {
      client.setQueryData(itemApi.keys.detail(item.id), item);
    },
  );
  await vi.waitFor(() => {
    expect(seen.inputs.has(QTY)).toBe(true);
  });
  return page;
}

const byId = (page: ClientPage, tag: string, id: string) =>
  page.elements(tag).find((element) => element.getAttribute('id') === id);
/** The units offered; `null` when the line has no unit dropdown. */
const offered = (page: ClientPage) =>
  byId(page, 'ul', `${UNIT}-options`)
    ?.childNodes.map((node) => node.textContent)
    .filter((text) => text !== '') ?? null;
const noteUnder = (page: ClientPage, name: string) =>
  byId(page, 'p', `${name}-note`)?.textContent ?? null;

function type(name: string, value: string): void {
  propsOf(seen.inputs, name).onChange({ target: { value } });
}
function chooseItem(id: string): void {
  propsOf(seen.comboboxes, 'lines[0].itemId').onChange(id);
}
async function chooseUnit(value: string): Promise<void> {
  propsOf(seen.selects, UNIT).onChange(value);
  await vi.waitFor(() => {
    expect(propsOf(seen.selects, UNIT).value).toBe(value);
  });
}

beforeEach(() => {
  seen.form = undefined;
  seen.inputs.clear();
  seen.selects.clear();
  seen.comboboxes.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('the unit choice', () => {
  /** The unit shown after the quantity when there is nothing to choose. */
  const hasSuffix = (page: ClientPage) =>
    page.elements('span').some((element) => element.textContent === 'PCS');

  it('is not there for an item without a second unit', async () => {
    const pieces = { ...PIECES_LINE, itemId: SCREW_ITEM.id };
    const page = await open(pieces, { units: UNITS }, SCREW_ITEM);
    expect(offered(page)).toBeNull();
    expect(hasSuffix(page)).toBe(true);
    expect(noteUnder(page, QTY)).toBeNull();
    expect(noteUnder(page, RATE)).toBeNull();
  });

  it('is not there on a stock document, even when the item has a second unit', async () => {
    const page = await open(PIECES_LINE, { mode: 'qty' });
    expect(offered(page)).toBeNull();
    expect(hasSuffix(page)).toBe(true);
  });

  it('offers the main unit first and says what the quantity and rate are in', async () => {
    const page = await open(PIECES_LINE);
    expect(offered(page)).toEqual(['PCS', 'BOX']);
    expect(propsOf(seen.selects, UNIT).value).toBe(MAIN);
    expect(noteUnder(page, QTY)).toBeNull();
    expect(noteUnder(page, RATE)).toBe('per PCS');

    await chooseUnit(BOX.id);
    expect(line()).toMatchObject({ uomId: BOX.id, qty: '2' });
    expect(noteUnder(page, QTY)).toBe('= 24 PCS');
    expect(noteUnder(page, RATE)).toBe('per BOX');
    expect(propsOf(seen.inputs, QTY)['aria-describedby']).toBe(`${QTY}-note`);

    type(QTY, '3');
    await vi.waitFor(() => {
      expect(noteUnder(page, QTY)).toBe('= 36 PCS');
    });
  });

  it('ignores a value that is not one of its units', async () => {
    await open(TWO_BOX_LINE);
    propsOf(seen.selects, UNIT).onChange('');
    expect(line()).toEqual(TWO_BOX_LINE);
  });

  it('is there to replace a unit the item no longer has', async () => {
    const page = await open(TWO_BOX_LINE, { units: UNITS }, { ...SCREW_ITEM, id: NAIL_ITEM.id });
    expect(offered(page)).toEqual(['PCS']);
    expect(propsOf(seen.selects, UNIT).value).toBe('');
    propsOf(seen.selects, UNIT).onChange(MAIN);
    expect(line().uomId).toBeNull();
    await vi.waitFor(() => {
      expect(offered(page)).toBeNull();
    });
  });
});

describe('the rate when the unit changes', () => {
  it("fills the item's price per piece, then per box", async () => {
    const page = await open(emptyPricedLine(), { units: UNITS, prefillRate: 'purchasePrice' });
    chooseItem(NAIL.id);
    await vi.waitFor(() => {
      expect(line()).toMatchObject({ rate: '10.00', gstRate: '18', uomId: null });
      expect(offered(page)).toEqual(['PCS', 'BOX']);
    });
    await chooseUnit(BOX.id);
    expect(line().rate).toBe('120.00');
    type(QTY, '2');
    // 2 boxes at 120.00, plus 18%.
    await vi.waitFor(() => {
      expect(page.text()).toContain('283.20');
    });
  });

  it('there and back gives exactly the first rate, however often', async () => {
    await open(TWO_BOX_LINE);
    for (let round = 0; round < 3; round += 1) {
      await chooseUnit(MAIN);
      expect(line().rate).toBe('8.33');
      await chooseUnit(BOX.id);
      expect(line().rate).toBe('100.00');
    }
  });

  it('never changes a rate the user typed', async () => {
    await open(TWO_BOX_LINE);
    type(RATE, '95');
    expect(line().rateBasis).toBeNull();
    await chooseUnit(MAIN);
    expect(line()).toMatchObject({ rate: '95', uomId: null });
    await chooseUnit(BOX.id);
    expect(line()).toMatchObject({ rate: '95', uomId: BOX.id });
  });
});

describe('another item', () => {
  it('starts in its main unit, keeping the typed quantity and rate', async () => {
    const page = await open(TWO_BOX_LINE);
    type(RATE, '95');
    chooseItem(SCREW_ITEM.id);
    expect(line()).toMatchObject({
      itemId: SCREW_ITEM.id,
      uomId: null,
      qty: '2',
      rate: '95',
    });
    await vi.waitFor(() => {
      expect(offered(page)).toBeNull();
    });
  });
});

describe("the server's message", () => {
  const UNIT_MESSAGE = 'This item is not bought in BOX.';
  const QTY_MESSAGE = 'BOX allows no decimals.';

  it('on the unit shows under it; choosing another unit clears it and the one on the quantity', async () => {
    const page = await open(TWO_BOX_LINE);
    const { fields } = documentFormErrors(
      new ApiError(400, 'validation_failed', 'Check the highlighted fields.', {
        fields: [
          { path: 'lines.0.uomId', message: UNIT_MESSAGE },
          { path: 'lines.0.qty', message: QTY_MESSAGE },
        ],
      }),
      { header: [], lineFields: LINE_FIELDS.priced, lineCount: 1 },
    );
    applyServerFieldErrors(form(), fields);
    await vi.waitFor(() => {
      expect(byId(page, 'div', `${UNIT}-error`)?.textContent).toBe(UNIT_MESSAGE);
    });
    expect(byId(page, 'div', `${QTY}-error`)?.textContent).toBe(QTY_MESSAGE);
    const trigger = byId(page, 'button', UNIT);
    expect(trigger?.getAttribute('aria-label')).toBe('Unit, line 1');
    expect(trigger?.getAttribute('aria-invalid')).toBe('true');
    expect(trigger?.getAttribute('aria-describedby')).toBe(`${UNIT}-error`);

    await chooseUnit(MAIN);
    await vi.waitFor(() => {
      expect(page.text()).not.toContain(UNIT_MESSAGE);
      expect(page.text()).not.toContain(QTY_MESSAGE);
    });
  });
});

describe('the minimum order hint', () => {
  const HINT = 'Minimum order is 24 PCS.';

  it('compares boxes with a minimum in pieces', async () => {
    const page = await open(PIECES_LINE, { units: UNITS, showMinOrderHint: true });
    expect(page.text()).toContain(HINT);
    // 2 pieces are too few, 2 boxes are exactly the minimum.
    await chooseUnit(BOX.id);
    expect(page.text()).not.toContain(HINT);
    type(QTY, '1');
    await vi.waitFor(() => {
      expect(page.text()).toContain(HINT);
    });
    expect(propsOf(seen.inputs, QTY)['aria-describedby']).toBe(`${QTY}-note ${QTY}-hint`);
  });
});
