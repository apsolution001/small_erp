import {
  customerInputSchema,
  leadInputSchema,
  type CustomerDetail,
  type LeadDetail,
} from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { toCustomerRequest } from '@/modules/masters/customer/customer-form';
import {
  customerPrefill,
  emptyLeadValues,
  toConvertCustomerValues,
  toLeadFormValues,
  toLeadRequest,
} from './lead-form';

const LEAD: LeadDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  personName: 'Amit Shah',
  companyName: 'Shree Traders',
  mobile: '9876543210',
  email: 'amit@shree.in',
  source: 'REFERRAL',
  title: null,
  stage: { id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f', name: 'Contacted', kind: 'OPEN' },
  customer: null,
  expectedValue: '0.00',
  expectedCloseDate: null,
  closedAt: null,
  assignedTo: { id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', name: 'Ravi Kumar' },
  notes: null,
  contactPersons: [],
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

const CREATOR_ID = '7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6';

const SEEMA = {
  id: '6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e',
  name: 'Seema Shah',
  designation: 'Accounts',
  mobile: null,
  email: 'seema@shree.in',
  isPrimary: false,
};
const RAJ = {
  id: '8d9e0f1a-2b3c-4d4e-9f5a-6b7c8d9e0f1a',
  name: 'Raj Mehta',
  designation: null,
  mobile: '9123456780',
  email: null,
  isPrimary: false,
};
const WITH_PEOPLE: LeadDetail = { ...LEAD, contactPersons: [SEEMA, RAJ] };

describe('lead form values', () => {
  it('starts a new lead in the first open stage, with no source, assigned to its creator', () => {
    const values = emptyLeadValues(CREATOR_ID);
    expect(toLeadRequest(values).stageId).toBeNull();
    expect(values.source).toBe('');
    expect(toLeadRequest(values).assignedToId).toBe(CREATOR_ID);
  });

  it('sends nobody assigned when the creator clears Assigned to', () => {
    const values = { ...emptyLeadValues(CREATOR_ID), assignedToId: '' };
    expect(toLeadRequest(values).assignedToId).toBeNull();
  });

  it('round-trips a saved lead into a body the shared contract accepts', () => {
    const values = toLeadFormValues(LEAD);
    expect(values.notes).toBe('');
    expect(values.assignedToId).toBe(LEAD.assignedTo?.id);
    const parsed = leadInputSchema.parse(toLeadRequest(values));
    expect(parsed).toMatchObject({
      personName: 'Amit Shah',
      companyName: 'Shree Traders',
      source: 'REFERRAL',
      stageId: LEAD.stage.id,
      assignedToId: LEAD.assignedTo?.id,
      notes: null,
    });
  });

  it('keeps the lead’s other contact persons with their ids, and never sends a primary', () => {
    const values = toLeadFormValues(WITH_PEOPLE);
    expect(values.contactPersons.map((p) => p.id)).toEqual([SEEMA.id, RAJ.id]);
    const [first] = values.contactPersons;
    if (first === undefined) throw new Error('no person');
    // A copy typed as a new line, with Primary on (a lead line has no primary: not sent).
    const body = toLeadRequest({
      ...values,
      contactPersons: [...values.contactPersons, { ...first, id: null, isPrimary: true }],
    });
    expect(body.contactPersons?.map((p) => p.id)).toEqual([SEEMA.id, RAJ.id, null]);
    for (const line of body.contactPersons ?? []) expect(line).not.toHaveProperty('isPrimary');
    const parsed = leadInputSchema.parse(body);
    expect(parsed.contactPersons.map((p) => [p.name, p.designation, p.mobile])).toEqual([
      ['Seema Shah', 'Accounts', null],
      ['Raj Mehta', null, '9123456780'],
      ['Seema Shah', 'Accounts', null],
    ]);
  });

  it('sends a source not yet chosen as typed, for the backend to refuse', () => {
    expect(leadInputSchema.safeParse(toLeadRequest(emptyLeadValues(CREATOR_ID))).success).toBe(
      false,
    );
  });
});

describe('convert to customer prefill', () => {
  it('uses the company name, mobile, email and the suggested code', () => {
    const values = toConvertCustomerValues(LEAD, 'CUS-0007');
    expect(values).toMatchObject({
      code: 'CUS-0007',
      name: 'Shree Traders',
      mobile: '9876543210',
      email: 'amit@shree.in',
      shippingSameAsBilling: true,
    });
    expect(values.billing.stateCode).toBe('');
  });

  it('lists the lead’s own person as a NEW primary line, then its people WITH their ids', () => {
    const { contactPersons } = toConvertCustomerValues(WITH_PEOPLE, 'CUS-0007');
    expect(contactPersons).toEqual([
      {
        id: null,
        name: 'Amit Shah',
        designation: '',
        mobile: '9876543210',
        email: 'amit@shree.in',
        isPrimary: true,
      },
      {
        id: SEEMA.id,
        name: 'Seema Shah',
        designation: 'Accounts',
        mobile: '',
        email: 'seema@shree.in',
        isPrimary: false,
      },
      {
        id: RAJ.id,
        name: 'Raj Mehta',
        designation: '',
        mobile: '9123456780',
        email: '',
        isPrimary: false,
      },
    ]);
  });

  it('a lead without people converts with only its own person as the primary', () => {
    const { contactPersons } = toConvertCustomerValues({ ...LEAD, mobile: null, email: null }, '');
    expect(contactPersons).toEqual([
      { id: null, name: 'Amit Shah', designation: '', mobile: '', email: '', isPrimary: true },
    ]);
  });

  it('sends the prefilled people (one primary, ids kept) in a body the contract accepts', () => {
    const values = toConvertCustomerValues(WITH_PEOPLE, 'CUS-0007');
    const body = toCustomerRequest({
      ...values,
      billing: { ...values.billing, stateCode: '27' },
    });
    const parsed = customerInputSchema.parse(body);
    expect(parsed.contactPersons.map((p) => [p.id, p.isPrimary])).toEqual([
      [null, true],
      [SEEMA.id, false],
      [RAJ.id, false],
    ]);
  });

  it("uses the person's name when the lead has no company", () => {
    expect(toConvertCustomerValues({ ...LEAD, companyName: null }, '').name).toBe('Amit Shah');
  });

  it('becomes a valid customer body once the billing state is chosen', () => {
    const values = toConvertCustomerValues(LEAD, 'CUS-0007');
    expect(customerInputSchema.safeParse(toCustomerRequest(values)).success).toBe(false);
    const withState = { ...values, billing: { ...values.billing, stateCode: '27' } };
    expect(customerInputSchema.safeParse(toCustomerRequest(withState)).success).toBe(true);
  });
});

describe('customerPrefill (lead for an existing customer)', () => {
  /** Only what the prefill reads; the rest of the customer does not matter here. */
  const customer = (
    fields: Pick<CustomerDetail, 'name' | 'mobile' | 'email' | 'contactPersons'>,
  ): CustomerDetail => fields as CustomerDetail;
  const EMPTY = { personName: '', companyName: '', mobile: '', email: '' };
  const PRIMARY = { ...SEEMA, isPrimary: true, mobile: '9000000001', email: 'seema@acme.in' };

  it('fills the empty fields from the primary person, the company from the customer name', () => {
    const acme = customer({
      name: 'Acme Traders',
      mobile: '9111111111',
      email: 'office@acme.in',
      contactPersons: [RAJ, PRIMARY],
    });
    expect(customerPrefill(EMPTY, acme)).toEqual({
      personName: 'Seema Shah',
      companyName: 'Acme Traders',
      mobile: '9000000001',
      email: 'seema@acme.in',
    });
  });

  it('falls back to the customer’s own mobile and email when the primary has none', () => {
    const acme = customer({
      name: 'Acme Traders',
      mobile: '9111111111',
      email: 'office@acme.in',
      contactPersons: [{ ...PRIMARY, mobile: null, email: null }],
    });
    expect(customerPrefill(EMPTY, acme)).toMatchObject({
      mobile: '9111111111',
      email: 'office@acme.in',
    });
  });

  it('never overwrites typing: only fields still empty (blank counts as empty)', () => {
    const acme = customer({
      name: 'Acme Traders',
      mobile: '9111111111',
      email: null,
      contactPersons: [PRIMARY],
    });
    const typed = { personName: 'Amit', companyName: '  ', mobile: '98765', email: '' };
    expect(customerPrefill(typed, acme)).toEqual({
      companyName: 'Acme Traders',
      email: 'seema@acme.in',
    });
  });

  it('without a primary person, fills no person name and nothing the customer lacks', () => {
    const plain = customer({
      name: 'Plain Co',
      mobile: null,
      email: null,
      contactPersons: [RAJ],
    });
    expect(customerPrefill(EMPTY, plain)).toEqual({ companyName: 'Plain Co' });
  });
});
