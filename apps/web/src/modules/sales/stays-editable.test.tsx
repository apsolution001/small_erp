/**
 * An open quotation or sales order edit form while the document changes on the server
 * (`useStaysEditable`): a refetch that says "no longer editable" does not close it or lose what the
 * user typed, the refused save shows the server's message, and a page opened from an outdated
 * "not editable" copy still opens the form.
 */
import type { PermissionKey, Quotation, SalesOrder } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import { quotationApi } from './quotation/quotation.api';
import { QuotationEditPage } from './quotation/QuotationFormPage';
import { salesOrderApi } from './sales-order/sales-order.api';
import { SalesOrderEditPage } from './sales-order/SalesOrderFormPage';
import { CONFIRMED_ORDER, postingSession, SENT_QUOTATION } from './sales-test-data';

type EditForm = SubmittableForm & { setFieldValue: (name: string, value: unknown) => void };

const seen: { form?: unknown } = vi.hoisted(() => ({}));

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
vi.mock('@/core/options/OptionsCombobox', () => ({ OptionsCombobox: () => null }));
vi.mock('@/components/document/DocumentLinesEditor', () => ({ DocumentLinesEditor: () => null }));

const SELLER: PermissionKey[] = [
  'sales.quotation.view',
  'sales.quotation.edit',
  'sales.order.view',
  'sales.order.edit',
];
const routes: RouteObject[] = [
  { path: '/sales/quotations/:id/edit', element: <QuotationEditPage /> },
  { path: '/sales/orders/:id/edit', element: <SalesOrderEditPage /> },
];
const LOCKED = "This document can't be edited";

const LOCKED_QUOTATION: Quotation = {
  ...SENT_QUOTATION,
  salesOrder: { id: CONFIRMED_ORDER.id, number: CONFIRMED_ORDER.number },
};
const documents = [
  {
    name: 'quotation',
    path: `/sales/quotations/${SENT_QUOTATION.id}`,
    key: quotationApi.keys.detail(SENT_QUOTATION.id),
    editable: { ...SENT_QUOTATION, editable: true } satisfies Quotation,
    locked: LOCKED_QUOTATION,
  },
  {
    name: 'sales order',
    path: `/sales/orders/${CONFIRMED_ORDER.id}`,
    key: salesOrderApi.keys.detail(CONFIRMED_ORDER.id),
    editable: { ...CONFIRMED_ORDER, editable: true } satisfies SalesOrder,
    locked: { ...CONFIRMED_ORDER, status: 'PARTLY_DELIVERED' } satisfies SalesOrder,
  },
];

const hasForm = (page: ClientPage) => page.elements('form').length === 1;
function form(): EditForm {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return seen.form as EditForm;
}
const notes = () => (form().state.values as { notes: string }).notes;

beforeEach(() => {
  seen.form = undefined;
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe.each(documents)('$name edit form', ({ path, key, editable, locked }) => {
  it('stays open with what the user typed when a refetch says not editable', async () => {
    let current: Quotation | SalesOrder = editable;
    const message = 'It can no longer be changed.';
    serveApi({
      [`GET ${path}`]: () => current,
      [`PATCH ${path}`]: () => refusal(409, 'not_allowed', message),
    });
    const page = renderClient(`${path}/edit`, postingSession(SELLER), routes);
    await vi.waitFor(() => {
      expect(hasForm(page)).toBe(true);
    });
    form().setFieldValue('notes', 'Typed by the user');

    current = locked;
    await page.client.refetchQueries({ queryKey: key });
    expect(page.client.getQueryData(key)).toEqual(locked);
    // Let the page render the new answer.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hasForm(page)).toBe(true);
    expect(page.text()).not.toContain(LOCKED);
    expect(notes()).toBe('Typed by the user');

    await submitForm(form());
    await vi.waitFor(() => {
      expect(page.text()).toContain(message);
    });
    expect(notes()).toBe('Typed by the user');
  });

  it('never opens for a document that is not editable', async () => {
    serveApi({ [`GET ${path}`]: () => locked });
    const page = renderClient(`${path}/edit`, postingSession(SELLER), routes);
    await vi.waitFor(() => {
      expect(page.text()).toContain(LOCKED);
    });
    expect(seen.form).toBeUndefined();
  });

  it('opens once the fresh answer says editable, after an older copy that did not', async () => {
    serveApi({ [`GET ${path}`]: () => editable });
    const page = renderClient(`${path}/edit`, postingSession(SELLER), routes, (client) => {
      client.setQueryData(key, locked);
    });
    await vi.waitFor(() => {
      expect(hasForm(page)).toBe(true);
    });
    expect(page.text()).not.toContain(LOCKED);
  });
});
