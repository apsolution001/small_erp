/**
 * New quotation opened from a CRM lead (`/sales/quotations/new?leadId=…`): the prefilled form, what
 * it saves and where Cancel goes. No browser: the form the page rendered is caught and submitted,
 * and `useNavigate` records where the page goes.
 */
import type { CustomerDetail, LeadDetail, PermissionKey } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type * as ReactRouter from 'react-router';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import { leadApi } from '@/modules/crm/lead/lead.api';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { paymentTermApi } from '@/modules/masters/payment-term/payment-term.api';
import { quotationApi } from './quotation.api';
import { QuotationCreatePage } from './QuotationFormPage';

const seen = vi.hoisted(() => ({
  navigate: vi.fn(),
  form: undefined as SubmittableForm | undefined,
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

const TERM = { id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718', name: 'Net 30' };
const CUSTOMER: CustomerDetail = {
  id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
  code: 'CUS-0009',
  name: 'Shree Traders',
  primaryContact: null,
  contactPersons: [],
  mobile: '9876543210',
  email: null,
  gstin: null,
  billing: { address: null, city: 'Pune', stateCode: '27', pincode: null },
  shippingSameAsBilling: true,
  shipping: null,
  paymentTerm: TERM,
  openingBalance: '0.00',
  openingBalanceDate: null,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const LEAD: LeadDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  personName: 'Amit Shah',
  companyName: 'Shree Traders',
  mobile: '9876543210',
  email: null,
  source: 'REFERRAL',
  title: 'Plant expansion',
  stage: { id: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a', name: 'Qualified', kind: 'OPEN' },
  customer: { id: CUSTOMER.id, code: CUSTOMER.code, name: CUSTOMER.name },
  expectedValue: '0.00',
  expectedCloseDate: null,
  closedAt: null,
  assignedTo: null,
  notes: null,
  contactPersons: [],
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

const NEW_URL = '/sales/quotations/new';
const LEAD_URL = `/crm/leads/${LEAD.id}`;
const RETURN_TO = `returnTo=${encodeURIComponent(LEAD_URL)}`;
const FROM_LEAD_URL = `${NEW_URL}?leadId=${LEAD.id}&${RETURN_TO}`;
const QUOTER: PermissionKey[] = [
  'crm.lead.view',
  'masters.customer.view',
  'sales.quotation.view',
  'sales.quotation.create',
];
const routes: RouteObject[] = [{ path: NEW_URL, element: <QuotationCreatePage /> }];

/** The dropdown names are loaded by the chosen id (`include`), so a wrong id shows no name. */
function fillNames(client: QueryClient): void {
  const names: [readonly unknown[], string, string | null, string][] = [
    [customerApi.options.key, CUSTOMER.id, CUSTOMER.code, CUSTOMER.name],
    [paymentTermApi.options.key, TERM.id, null, TERM.name],
    [leadApi.options.key, LEAD.id, null, 'Plant expansion'],
  ];
  for (const [key, id, code, name] of names) {
    client.setQueryData([...key, { include: id }], {
      items: [{ id, code, name, isActive: true }],
      truncated: false,
    });
  }
}

const withLead =
  (lead: LeadDetail = LEAD, customer: CustomerDetail | null = CUSTOMER) =>
  (client: QueryClient) => {
    // The cached lead is up to date: the page does not wait for a refetch.
    client.setDefaultOptions({ queries: { staleTime: Infinity } });
    client.setQueryData(leadApi.keys.detail(lead.id), lead);
    if (customer !== null) client.setQueryData(customerApi.keys.detail(customer.id), customer);
    fillNames(client);
  };

const open = (url: string, fill?: (client: QueryClient) => void, permissions = QUOTER) =>
  renderPage(url, testSession(permissions), routes, fill);

/** The text a dropdown shows, by its field id. */
function shown(html: string, fieldId: string): string {
  const found = new RegExp(`<button[^>]* id="${fieldId}"[^>]*>(.*?)</button>`, 's').exec(html);
  return (found?.[1] ?? '').replace(/<[^>]*>/g, '');
}

/** Where the link with this accessible name goes; `null` when there is none. */
function linkHref(html: string, name: string): string | null {
  for (const [, attributes = '', content = ''] of html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)) {
    if (content.replace(/<[^>]*>/g, '').trim() !== name) continue;
    return /href="([^"]*)"/.exec(attributes)?.[1]?.replaceAll('&amp;', '&') ?? null;
  }
  return null;
}

/** Presses "Save draft" of the page rendered last. */
function submit(): Promise<void> {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return submitForm(seen.form);
}

type Create = ReturnType<typeof quotationApi.useCreate>;
const createQuotation = vi.fn();
const SAVED_ID = '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0';

beforeEach(() => {
  seen.navigate.mockReset();
  seen.form = undefined;
  createQuotation.mockReset().mockResolvedValue({ id: SAVED_ID });
  vi.spyOn(quotationApi, 'useCreate').mockReturnValue({
    isPending: false,
    mutateAsync: createQuotation,
  } as unknown as Create);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('new quotation from a lead', () => {
  it('opens with the lead, its customer and the customer’s payment term chosen', () => {
    const html = open(FROM_LEAD_URL, withLead());
    expect(html).toContain('New quotation');
    expect(shown(html, 'leadId')).toBe('Plant expansion');
    expect(shown(html, 'customerId')).toBe('CUS-0009 — Shree Traders');
    expect(shown(html, 'paymentTermId')).toBe('Net 30');
  });

  it('saves the draft with the lead, customer and payment term, then opens it', async () => {
    open(FROM_LEAD_URL, withLead());
    await submit();
    expect(createQuotation).toHaveBeenCalledOnce();
    expect(createQuotation.mock.calls[0]?.[0]).toMatchObject({
      leadId: LEAD.id,
      customerId: CUSTOMER.id,
      paymentTermId: TERM.id,
    });
    expect(seen.navigate.mock.calls).toEqual([
      [`/sales/quotations/${SAVED_ID}`, { replace: true }],
    ]);
  });

  it('Cancel returns to the lead', () => {
    expect(linkHref(open(FROM_LEAD_URL, withLead()), 'Cancel')).toBe(LEAD_URL);
  });

  it('leaves the payment term empty when the customer has none', () => {
    const html = open(FROM_LEAD_URL, withLead(LEAD, { ...CUSTOMER, paymentTerm: null }));
    expect(shown(html, 'customerId')).toBe('CUS-0009 — Shree Traders');
    expect(shown(html, 'paymentTermId')).toBe('No payment term');
  });

  it('still opens with lead and customer for a user who may not read customers', () => {
    const permissions = QUOTER.filter((permission) => permission !== 'masters.customer.view');
    const html = open(FROM_LEAD_URL, withLead(LEAD, null), permissions);
    expect(shown(html, 'leadId')).toBe('Plant expansion');
    expect(shown(html, 'customerId')).toBe('CUS-0009 — Shree Traders');
    expect(shown(html, 'paymentTermId')).toBe('No payment term');
  });

  it('waits for the lead instead of opening an empty form', () => {
    const html = open(FROM_LEAD_URL);
    expect(html).toContain('aria-label="Loading"');
    expect(html).not.toContain('id="customerId"');
  });

  it('a lead without a customer: no form, but the way to convert it first', () => {
    const lead: LeadDetail = { ...LEAD, customer: null };
    const converter: PermissionKey[] = [...QUOTER, 'crm.lead.edit', 'masters.customer.create'];
    const html = open(FROM_LEAD_URL, withLead(lead), converter);
    expect(html).toContain('This lead is not a customer yet');
    expect(html).not.toContain('id="customerId"');
    expect(linkHref(html, 'Convert to customer')).toBe(
      `${LEAD_URL}/convert?next=quotation&${RETURN_TO}`,
    );
    expect(linkHref(open(FROM_LEAD_URL, withLead(lead)), 'Convert to customer')).toBeNull();
  });
});

describe('new quotation without a lead', () => {
  it.each([
    ['no leadId', NEW_URL],
    ['a malformed leadId', `${NEW_URL}?leadId=not-an-id`],
  ])('%s: the form is empty, as before', async (_name, url) => {
    const html = open(url, withLead());
    expect(shown(html, 'leadId')).toBe('No lead');
    expect(shown(html, 'customerId')).toBe('Choose a customer');
    expect(shown(html, 'paymentTermId')).toBe('No payment term');
    expect(linkHref(html, 'Cancel')).toBe('/sales/quotations');
    await submit();
    expect(createQuotation.mock.calls[0]?.[0]).toMatchObject({
      leadId: null,
      customerId: '',
      paymentTermId: null,
    });
  });
});
