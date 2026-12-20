import { customerInputSchema, type CustomerDetail } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/core/api/api-error';
import { serverFormErrors } from '@/core/forms/server-errors';
import {
  CUSTOMER_FORM_ERRORS,
  emptyCustomerValues,
  toCustomerFormValues,
  toCustomerRequest,
} from './customer-form';

const CUSTOMER: CustomerDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'CUS-0001',
  name: 'Shree Traders',
  primaryContact: null,
  contactPersons: [],
  mobile: '9876543210',
  email: null,
  gstin: '27AAAPL1234C1Z5',
  billing: { address: '12 MG Road', city: 'Pune', stateCode: '27', pincode: '411001' },
  shippingSameAsBilling: false,
  shipping: { address: null, city: 'Nashik', stateCode: '27', pincode: null },
  paymentTerm: { id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718', name: 'Net 30' },
  openingBalance: '0.00',
  openingBalanceDate: null,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

describe('customer form values', () => {
  it('starts a new customer with the suggested code, shipping same as billing, no term', () => {
    const values = emptyCustomerValues('CUS-0007');
    expect(values.code).toBe('CUS-0007');
    expect(values.shippingSameAsBilling).toBe(true);
    expect(values.billing.stateCode).toBe('');
    expect(values.paymentTermId).toBe('');
  });

  it('turns a saved customer into text values (null → empty)', () => {
    const values = toCustomerFormValues(CUSTOMER);
    expect(values.contactPersons).toEqual([]);
    expect(values.email).toBe('');
    expect(values.shipping).toEqual({ address: '', city: 'Nashik', stateCode: '27', pincode: '' });
    expect(values.paymentTermId).toBe(CUSTOMER.paymentTerm?.id);
  });

  it('round-trips a saved customer into a body the shared contract accepts', () => {
    const body = toCustomerRequest(toCustomerFormValues(CUSTOMER));
    const parsed = customerInputSchema.parse(body);
    expect(parsed.shipping).toEqual({
      address: null,
      city: 'Nashik',
      stateCode: '27',
      pincode: null,
    });
    expect(parsed.paymentTermId).toBe(CUSTOMER.paymentTerm?.id);
  });

  it('sends shipping as null when same as billing, and no payment term as null', () => {
    const values = {
      ...toCustomerFormValues(CUSTOMER),
      shippingSameAsBilling: true,
      paymentTermId: '',
    };
    const body = toCustomerRequest(values);
    expect(body.shipping).toBeNull();
    expect(body.paymentTermId).toBeNull();
  });
});

describe('customer server errors', () => {
  it('puts nested address errors under their nested fields, other paths in the Alert', () => {
    const error = new ApiError(400, 'validation_failed', 'Some fields are not valid.', {
      fields: [
        { path: 'billing.stateCode', message: 'Choose a state.' },
        { path: 'shipping.city', message: 'Use at most 80 characters.' },
        { path: 'code', message: 'This code is already used.' },
      ],
    });
    expect(serverFormErrors(error, CUSTOMER_FORM_ERRORS)).toEqual({
      fields: {
        'billing.stateCode': 'Choose a state.',
        'shipping.city': 'Use at most 80 characters.',
        code: 'This code is already used.',
      },
      form: null,
    });

    const whole = new ApiError(400, 'validation_failed', 'Some fields are not valid.', {
      fields: [{ path: 'shipping', message: 'Enter the shipping address.' }],
    });
    expect(serverFormErrors(whole, CUSTOMER_FORM_ERRORS)).toEqual({
      fields: {},
      form: 'Some fields are not valid.',
    });
  });
});
