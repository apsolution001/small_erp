/**
 * Sales order form as it changes after its first render, mounted with React's client renderer and
 * a mocked API: opened from a quotation (`/sales/orders/new?quotationId=…`), and the quotation of
 * an order being edited cleared or its customer changed.
 *
 * The dropdowns and the lines editor need a real browser, so plain stand-ins take their place; a
 * test chooses through the props the page gave them and reads the values from the page's form.
 */
import type { PermissionKey, Quotation } from '@erp/shared';
import type * as ReactRouter from 'react-router';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  renderClient,
  serveApi,
  unmountPages,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import type { OptionsComboboxProps } from '@/core/options/OptionsCombobox';
import { quotationApi } from '../quotation/quotation.api';
import {
  CONFIRMED_ORDER,
  CUSTOMER,
  DRAFT_ORDER,
  OTHER_CUSTOMER_ID,
  postingSession,
  SENT_QUOTATION,
  TERM,
} from '../sales-test-data';
import { linesFromQuotation, type SalesOrderFormValues } from './sales-order-form';
import { salesOrderApi } from './sales-order.api';
import { SalesOrderCreatePage, SalesOrderEditPage } from './SalesOrderFormPage';

const seen = vi.hoisted(() => ({
  navigate: vi.fn(),
  form: undefined as SubmittableForm | undefined,
  /** The latest props of each dropdown, by field name. */
  comboboxes: new Map<string, unknown>(),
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

vi.mock('@/core/options/OptionsCombobox', () => ({
  OptionsCombobox: (props: OptionsComboboxProps) => {
    seen.comboboxes.set(props.id ?? '', props);
    return null;
  },
}));

vi.mock('@/components/document/DocumentLinesEditor', () => ({ DocumentLinesEditor: () => null }));

/** No customer or company permission, so the form asks for nothing but the quotation. */
const SELLER: PermissionKey[] = [
  'sales.order.view',
  'sales.order.create',
  'sales.order.edit',
  'sales.quotation.view',
];
const routes: RouteObject[] = [
  { path: '/sales/orders/new', element: <SalesOrderCreatePage /> },
  { path: '/sales/orders/:id/edit', element: <SalesOrderEditPage /> },
];
const FROM_QUOTATION_URL = `/sales/orders/new?quotationId=${SENT_QUOTATION.id}`;
const GET_QUOTATION = `GET /sales/quotations/${SENT_QUOTATION.id}`;
const ALREADY_ORDERED = 'This quotation already has a sales order';
const ORDERED: Quotation = {
  ...SENT_QUOTATION,
  salesOrder: { id: CONFIRMED_ORDER.id, number: CONFIRMED_ORDER.number },
};

const openFromQuotation = (cached?: Quotation): ClientPage =>
  renderClient(FROM_QUOTATION_URL, postingSession(SELLER), routes, (client) => {
    if (cached) client.setQueryData(quotationApi.keys.detail(cached.id), cached);
  });

const hasForm = (page: ClientPage) => page.elements('form').length === 1;

function form(): SubmittableForm {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return seen.form;
}
const values = () => form().state.values as SalesOrderFormValues;

function combobox(fieldName: string): OptionsComboboxProps {
  const props = seen.comboboxes.get(fieldName) as OptionsComboboxProps | undefined;
  if (props === undefined) throw new Error(`The page has no dropdown "${fieldName}".`);
  return props;
}

/** Lets answers that already arrived reach the page, before checking that nothing changed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(() => {
  seen.navigate.mockReset();
  seen.form = undefined;
  seen.comboboxes.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('new sales order from a quotation', () => {
  it('waits for the fresh quotation, then opens filled from it, not from the cached copy', async () => {
    let answer: (quotation: Quotation) => void = () => undefined;
    const calls = serveApi({
      [GET_QUOTATION]: () =>
        new Promise<Quotation>((resolve) => {
          answer = resolve;
        }),
    });
    const outdated: Quotation = {
      ...SENT_QUOTATION,
      lines: SENT_QUOTATION.lines.map((line) => ({ ...line, qty: '3.000', enteredQty: '3.000' })),
    };
    const page = openFromQuotation(outdated);
    await vi.waitFor(() => {
      expect(callsTo(calls, GET_QUOTATION)).toHaveLength(1);
      expect(page.isLoading()).toBe(true);
    });
    expect(hasForm(page)).toBe(false);

    answer(SENT_QUOTATION);
    await vi.waitFor(() => {
      expect(hasForm(page)).toBe(true);
    });
    expect(page.isLoading()).toBe(false);
    expect(page.text()).toContain('New sales order');
    expect(values()).toMatchObject({
      customerId: CUSTOMER.id,
      quotationId: SENT_QUOTATION.id,
      paymentTermId: TERM.id,
      lines: linesFromQuotation(SENT_QUOTATION),
    });
    // The amount preview of those lines: 10 × 150.00, 5% discount, 18% GST.
    expect(page.text()).toContain('1,681.50');
  });

  it('already ordered meanwhile: the message and links instead of the form', async () => {
    serveApi({ [GET_QUOTATION]: () => ORDERED });
    // The cached copy still says that the quotation is free.
    const page = openFromQuotation(SENT_QUOTATION);
    await vi.waitFor(() => {
      expect(page.text()).toContain(ALREADY_ORDERED);
    });
    expect(page.text()).toContain(
      'QUO-1226-0007 can be used again only after its order is cancelled.',
    );
    expect(page.linkHref('Open sales order SOR-1226-0003')).toBe(
      `/sales/orders/${CONFIRMED_ORDER.id}`,
    );
    expect(page.linkHref('Open the quotation')).toBe(`/sales/quotations/${SENT_QUOTATION.id}`);
    // The form was never shown, not even before the answer.
    expect(seen.form).toBeUndefined();
  });

  it('ordered by a draft: links to the draft, which must be deleted first', async () => {
    serveApi({
      [GET_QUOTATION]: () => ({
        ...SENT_QUOTATION,
        salesOrder: { id: DRAFT_ORDER.id, number: null },
      }),
    });
    const page = openFromQuotation();
    await vi.waitFor(() => {
      expect(page.text()).toContain(ALREADY_ORDERED);
    });
    expect(page.text()).toContain('can be used again only after its order is deleted.');
    expect(page.linkHref('Open draft sales order')).toBe(`/sales/orders/${DRAFT_ORDER.id}`);
  });

  it('stays open after saving, when the refreshed quotation has this very order', async () => {
    let quotation = SENT_QUOTATION;
    const calls = serveApi({
      [GET_QUOTATION]: () => quotation,
      'POST /sales/orders': () => {
        quotation = ORDERED;
        return CONFIRMED_ORDER;
      },
    });
    const page = openFromQuotation();
    await vi.waitFor(() => {
      expect(hasForm(page)).toBe(true);
    });

    await submitForm(form());
    expect(callsTo(calls, 'POST /sales/orders')[0]?.body).toMatchObject({
      quotationId: SENT_QUOTATION.id,
      customerId: CUSTOMER.id,
    });
    expect(seen.navigate.mock.calls).toEqual([
      [`/sales/orders/${CONFIRMED_ORDER.id}`, { replace: true }],
    ]);
    await vi.waitFor(() => {
      expect(page.client.getQueryData(quotationApi.keys.detail(SENT_QUOTATION.id))).toEqual(
        ORDERED,
      );
    });
    await settle();
    expect(hasForm(page)).toBe(true);
    expect(page.text()).not.toContain(ALREADY_ORDERED);
  });
});

describe('the quotation of an order being edited', () => {
  /** The API lists no free quotation: whatever is offered was added by the form. */
  async function openEdit(): Promise<ClientPage> {
    serveApi({
      [`GET /sales/orders/${DRAFT_ORDER.id}`]: () => DRAFT_ORDER,
      'GET /sales/quotations': () => ({ items: [], total: 0, page: 1, pageSize: 50 }),
    });
    const url = `/sales/orders/${DRAFT_ORDER.id}/edit`;
    const page = renderClient(url, postingSession(SELLER), routes, (client) => {
      client.setQueryData(salesOrderApi.keys.detail(DRAFT_ORDER.id), DRAFT_ORDER);
    });
    await vi.waitFor(() => {
      expect(combobox('quotationId').value).toBe(SENT_QUOTATION.id);
    });
    return page;
  }
  async function offeredIds(): Promise<string[]> {
    const { items } = await combobox('quotationId').source.fetch({}, new AbortController().signal);
    return items.map((item) => item.id);
  }

  it('is offered again after clearing it; its lines are no longer linked', async () => {
    await openEdit();
    combobox('quotationId').onChange(null, null);
    await vi.waitFor(() => {
      expect(combobox('quotationId').value).toBeNull();
    });
    expect(values().quotationId).toBe('');
    expect(values().lines.map((line) => line.quotationLineId)).toEqual([null]);
    expect(await offeredIds()).toEqual([SENT_QUOTATION.id]);
  });

  it('is cleared and no longer offered when another customer is chosen', async () => {
    await openEdit();
    combobox('customerId').onChange(OTHER_CUSTOMER_ID, null);
    await vi.waitFor(() => {
      expect(combobox('customerId').value).toBe(OTHER_CUSTOMER_ID);
      expect(combobox('quotationId').value).toBeNull();
    });
    expect(await offeredIds()).toEqual([]);
  });
});
