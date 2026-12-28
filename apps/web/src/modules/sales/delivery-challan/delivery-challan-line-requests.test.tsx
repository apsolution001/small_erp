/**
 * How often a long challan asks for item names: never for lines whose item is known. The API allows
 * a limited number of requests per minute, so opening, changing the warehouse and saving must not
 * ask once per line. The real dropdowns and lines editor, on a fake API (`picker-test-utils.tsx`).
 */
import type { DeliveryChallan, Option, PermissionKey } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import {
  BOLT,
  ITEM_OPTIONS,
  label,
  MAIN,
  openForm,
  picker,
  PIPE,
  ROD,
  serveStock,
  YARD,
} from '@/components/document/picker-test-utils';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import { PLAIN_ITEM } from '@/modules/masters/item/item-test-data';
import { CUSTOMER, IN_KG } from '../sales-test-data';
import { deliveryChallanApi } from './delivery-challan.api';
import { emptyDeliveryChallanLine, type DeliveryChallanLineValues } from './delivery-challan-form';
import { DeliveryChallanCreatePage, DeliveryChallanEditPage } from './DeliveryChallanFormPage';

/** The parts of the challan's form the tests use. */
interface ChallanForm extends SubmittableForm {
  readonly pushFieldValue: (name: 'lines', line: DeliveryChallanLineValues) => void;
  readonly removeFieldValue: (name: 'lines', index: number) => Promise<void>;
}
const seen = vi.hoisted((): { form?: unknown } => ({}));

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);
/** The real form element, which also remembers the form. */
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

const NEW_URL = '/sales/delivery-challans/new';
const routes: RouteObject[] = [
  { path: NEW_URL, element: <DeliveryChallanCreatePage /> },
  { path: '/sales/delivery-challans/:id/edit', element: <DeliveryChallanEditPage /> },
  { path: '/sales/delivery-challans/:id', element: <p>Saved</p> },
];
const LINE_COUNT = 100;
const ID = '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e';
const CHALLAN = `/sales/delivery-challans/${ID}`;

const itemNo = (no: number): Option => ({
  id: `3c4d5e6f-7a8b-4c9d-8e0f-${String(no).padStart(12, '0')}`,
  code: `ITEM-${String(no).padStart(4, '0')}`,
  name: `Part ${String(no)}`,
  isActive: true,
});
const MANY = Array.from({ length: LINE_COUNT }, (_, index) => itemNo(index + 1));

function draftOf(items: readonly Option[]): DeliveryChallan {
  return {
    id: ID,
    number: null,
    documentDate: '2026-12-09',
    notes: null,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
    postedAt: null,
    cancelledAt: null,
    status: 'DRAFT',
    customer: CUSTOMER,
    salesOrder: null,
    warehouse: { id: MAIN.id, code: 'MAIN', name: MAIN.name },
    vehicleNo: null,
    transporter: null,
    lines: items.map((item, index) => ({
      id: `7a8b9c0d-1e2f-4a3b-8c4d-${String(index + 1).padStart(12, '0')}`,
      lineNo: index + 1,
      item: { id: item.id, code: item.code ?? '', name: item.name, uomCode: 'KG', uomDecimals: 3 },
      bin: null,
      qty: '4.000',
      enteredQty: '4.000',
      ...IN_KG,
      returnedQty: '0.000',
      salesOrderLineId: null,
    })),
  };
}

const itemPicker = (page: Parameters<typeof picker>[0], index: number) =>
  picker(page, `lines[${String(index)}].itemId`);

async function openDraft(
  items: readonly Option[],
  handlers: Readonly<Record<string, ApiHandler>> = {},
  permissions: PermissionKey[] = [],
) {
  const draft = draftOf(items);
  const calls = serveStock({ [MAIN.id]: [ROD], [YARD.id]: [BOLT] }, handlers);
  const page = await openForm(
    `${CHALLAN}/edit`,
    routes,
    (client) => {
      client.setQueryData(deliveryChallanApi.keys.detail(ID), draft);
    },
    permissions,
  );
  return {
    calls,
    page,
    draft,
    asked: () => callsTo(calls, ITEM_OPTIONS).map((call) => call.query),
  };
}

/** Requests are sent from effects; this waits past them, to prove that none was sent. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('a saved challan with many lines', () => {
  it('requests items only for a dropdown that is opened: not on open, warehouse change or save', async () => {
    const { calls, page, draft, asked } = await openDraft(MANY, {
      [`PATCH ${CHALLAN}`]: () => draft,
    });
    const last = itemPicker(page, LINE_COUNT - 1);
    const lastLabel = label(itemNo(LINE_COUNT));
    await settled();
    expect(last.shown()).toBe(lastLabel);
    expect(asked()).toEqual([]);

    await picker(page, 'warehouseId').choose(label(YARD));
    await settled();
    expect(last.shown()).toBe(lastLabel);
    expect(asked()).toEqual([]);

    await last.open();
    await vi.waitFor(() => {
      expect(asked()).toEqual([
        { inStock: 'true', warehouseId: YARD.id, include: itemNo(LINE_COUNT).id },
      ]);
    });
    await last.close();

    await submitForm(seen.form as ChallanForm);
    await vi.waitFor(() => {
      expect(page.text()).toContain('Saved');
    });
    await settled();
    expect(callsTo(calls, `PATCH ${CHALLAN}`)).toHaveLength(1);
    expect(asked()).toHaveLength(1);
  }, 30_000);

  it('requests nothing for closed dropdowns when stock moves while the form is open', async () => {
    const { page, asked } = await openDraft([ROD, BOLT]);
    await page.client.invalidateQueries({ queryKey: ['inventory'] });
    await settled();
    expect(asked()).toEqual([]);
  });
});

describe('items picked in this session', () => {
  it('stay known after a warehouse change and when a line above is removed', async () => {
    const calls = serveStock({ [MAIN.id]: [ROD, BOLT, PIPE], [YARD.id]: [] });
    const page = await openForm(NEW_URL, routes);
    const form = seen.form as ChallanForm;
    await picker(page, 'warehouseId').choose(label(MAIN));
    for (const [index, item] of [ROD, BOLT, PIPE].entries()) {
      if (index > 0) form.pushFieldValue('lines', emptyDeliveryChallanLine());
      await vi.waitFor(() => {
        expect(itemPicker(page, index).shown()).toBe('Choose an item');
      });
      await itemPicker(page, index).choose(label(item));
    }
    const asked = callsTo(calls, ITEM_OPTIONS).length;

    await picker(page, 'warehouseId').choose(label(YARD));
    await form.removeFieldValue('lines', 0);
    await vi.waitFor(() => {
      expect(itemPicker(page, 0).shown()).toBe(label(BOLT));
      expect(itemPicker(page, 1).shown()).toBe(label(PIPE));
    });
    await settled();
    expect(callsTo(calls, ITEM_OPTIONS)).toHaveLength(asked);
  });
});

describe('a line with an item that is no longer active', () => {
  const OLD: Option = { ...ROD, isActive: false };
  const OLD_LABEL = `${label(OLD)}Inactive`;
  const optionsAnswer = { [ITEM_OPTIONS]: () => ({ items: [OLD], truncated: false }) };

  it('has its badge at once for a user who may read items', async () => {
    const { page, asked } = await openDraft(
      [OLD],
      {
        ...optionsAnswer,
        [`GET /masters/items/${OLD.id}`]: () => ({ ...PLAIN_ITEM, isActive: false }),
      },
      ['masters.item.view'],
    );
    await vi.waitFor(() => {
      expect(itemPicker(page, 0).shown()).toBe(OLD_LABEL);
    });
    expect(asked()).toEqual([]);
  });

  it('has its badge from the first opening on for other users', async () => {
    const { page } = await openDraft([OLD], optionsAnswer);
    const item = itemPicker(page, 0);
    expect(item.shown()).toBe(label(OLD));
    await item.open();
    await vi.waitFor(() => {
      expect(item.shown()).toBe(OLD_LABEL);
    });
    await item.close();
    await picker(page, 'warehouseId').choose(label(YARD));
    expect(item.shown()).toBe(OLD_LABEL);
  });
});
