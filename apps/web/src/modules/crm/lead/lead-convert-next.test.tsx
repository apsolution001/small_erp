/**
 * Convert to customer with `?next=quotation` (the lead's "Create quotation" without a customer):
 * where a saved conversion goes. The web tests have no DOM, so the form the page rendered is
 * caught and submitted, and `useNavigate` records where the page goes.
 */
import type { LeadDetail, PermissionKey } from '@erp/shared';
import type * as ReactRouter from 'react-router';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { ApiError } from '@/core/api/api-error';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { leadApi } from './lead.api';
import { LeadConvertPage } from './LeadConvertPage';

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

const CUSTOMER = {
  id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
  code: 'CUS-0010',
  name: 'Shree Traders',
};
const LEAD: LeadDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  personName: 'Amit Shah',
  companyName: 'Shree Traders',
  mobile: '9876543210',
  email: null,
  source: 'REFERRAL',
  title: null,
  stage: { id: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a', name: 'Qualified', kind: 'OPEN' },
  customer: null,
  expectedValue: '0.00',
  expectedCloseDate: null,
  closedAt: null,
  assignedTo: null,
  notes: null,
  contactPersons: [],
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

const LEAD_URL = `/crm/leads/${LEAD.id}`;
const CONVERT_URL = `${LEAD_URL}/convert`;
const CUSTOMER_URL = `/masters/customers/${CUSTOMER.id}`;
const quotationUrl = (returnTo: string) =>
  `/sales/quotations/new?leadId=${LEAD.id}&returnTo=${encodeURIComponent(returnTo)}`;
const QUOTER: PermissionKey[] = [
  'crm.lead.view',
  'crm.lead.edit',
  'masters.customer.create',
  'sales.quotation.view',
  'sales.quotation.create',
];
const routes: RouteObject[] = [{ path: '/crm/leads/:id/convert', element: <LeadConvertPage /> }];

type Convert = ReturnType<typeof leadApi.useConvert>;
const convertLead = vi.fn();

function open(url: string, permissions = QUOTER, lead = LEAD): string {
  return renderPage(url, testSession(permissions), routes, (client) => {
    client.setQueryData(leadApi.keys.detail(lead.id), lead);
    client.setQueryData(customerApi.keys.nextCode, { code: CUSTOMER.code });
  });
}

/** Presses "Convert to customer" of the page rendered last. */
function submit(): Promise<void> {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return submitForm(seen.form);
}

/** Where the link with this accessible name goes; `null` when there is none. */
function linkHref(html: string, name: string): string | null {
  for (const [, attributes = '', content = ''] of html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)) {
    if (content.replace(/<[^>]*>/g, '').trim() !== name) continue;
    return /href="([^"]*)"/.exec(attributes)?.[1]?.replaceAll('&amp;', '&') ?? null;
  }
  return null;
}

beforeEach(() => {
  seen.navigate.mockReset();
  seen.form = undefined;
  convertLead.mockReset().mockResolvedValue({ lead: LEAD, customer: CUSTOMER });
  vi.spyOn(leadApi, 'useConvert').mockReturnValue({
    isPending: false,
    isError: false,
    error: null,
    mutateAsync: convertLead,
  } as unknown as Convert);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('after converting a lead', () => {
  it('next=quotation goes on to the new quotation of the lead, which returns to the lead', async () => {
    open(`${CONVERT_URL}?next=quotation&returnTo=${encodeURIComponent(LEAD_URL)}`);
    await submit();
    expect(convertLead).toHaveBeenCalledOnce();
    expect(seen.navigate.mock.calls).toEqual([[quotationUrl(LEAD_URL), { replace: true }]]);
  });

  it('next=quotation without returnTo still returns to the lead', async () => {
    open(`${CONVERT_URL}?next=quotation`);
    await submit();
    expect(seen.navigate.mock.calls).toEqual([[quotationUrl(LEAD_URL), { replace: true }]]);
  });

  it('without next opens the customer, as before', async () => {
    open(CONVERT_URL);
    await submit();
    expect(seen.navigate.mock.calls).toEqual([[CUSTOMER_URL, { replace: true }]]);
  });

  it.each(['order', 'QUOTATION', '', '//evil.example', '/sales/orders/new'])(
    'ignores the unknown next value "%s"',
    async (next) => {
      open(`${CONVERT_URL}?next=${encodeURIComponent(next)}`);
      await submit();
      expect(seen.navigate.mock.calls).toEqual([[CUSTOMER_URL, { replace: true }]]);
    },
  );

  it.each(['sales.quotation.view', 'sales.quotation.create'] as const)(
    'next=quotation without %s opens the customer',
    async (missing) => {
      open(
        `${CONVERT_URL}?next=quotation`,
        QUOTER.filter((permission) => permission !== missing),
      );
      await submit();
      expect(seen.navigate.mock.calls).toEqual([[CUSTOMER_URL, { replace: true }]]);
    },
  );

  it('a refused conversion stays on the page', async () => {
    convertLead.mockRejectedValue(new ApiError(409, 'conflict', 'This code is in use.'));
    open(`${CONVERT_URL}?next=quotation`);
    await submit();
    expect(convertLead).toHaveBeenCalledOnce();
    expect(seen.navigate).not.toHaveBeenCalled();
  });
});

describe('the convert page itself', () => {
  it('says that the quotation comes next, only with next=quotation; Cancel returns to the lead', () => {
    const next = open(`${CONVERT_URL}?next=quotation&returnTo=${encodeURIComponent(LEAD_URL)}`);
    expect(next).toContain('the new quotation opens next');
    expect(linkHref(next, 'Cancel')).toBe(LEAD_URL);
    expect(open(CONVERT_URL)).not.toContain('the new quotation opens next');
  });

  it('a lead that already has a customer continues to the quotation only with next=quotation', () => {
    const converted: LeadDetail = { ...LEAD, customer: CUSTOMER };
    const next = open(`${CONVERT_URL}?next=quotation`, QUOTER, converted);
    expect(linkHref(next, 'Continue to quotation')).toBe(quotationUrl(LEAD_URL));
    expect(linkHref(next, 'Open the customer')).toBe(CUSTOMER_URL);
    const plain = open(CONVERT_URL, QUOTER, converted);
    expect(linkHref(plain, 'Continue to quotation')).toBeNull();
    expect(linkHref(plain, 'Open the customer')).toBe(CUSTOMER_URL);
  });
});
