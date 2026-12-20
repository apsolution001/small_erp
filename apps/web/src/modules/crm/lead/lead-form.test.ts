import { customerInputSchema, leadInputSchema, type LeadDetail } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { toCustomerRequest } from '@/modules/masters/customer/customer-form';
import {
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
  status: 'CONTACTED',
  assignedTo: { id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', name: 'Ravi Kumar' },
  notes: null,
  convertedCustomer: null,
  contactPersons: [],
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

const CREATOR_ID = '7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6';

describe('lead form values', () => {
  it('starts a new lead as New, with no source, assigned to the user who creates it', () => {
    const values = emptyLeadValues(CREATOR_ID);
    expect(values.status).toBe('NEW');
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
      status: 'CONTACTED',
      assignedToId: LEAD.assignedTo?.id,
      notes: null,
    });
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
