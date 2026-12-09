import { followUpInputSchema, type FollowUp } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/core/api/api-error';
import {
  emptyFollowUpValues,
  followUpServerErrors,
  toFollowUpFormValues,
  toFollowUpRequest,
  toMarkDoneRequest,
} from './follow-up-form';

const ME = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const LEAD_ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const CUSTOMER_ID = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

const FOLLOW_UP: FollowUp = {
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  type: 'CALL',
  lead: { id: LEAD_ID, personName: 'Amit Shah' },
  customer: null,
  dueAt: '2026-12-10T05:00:00.000Z',
  assignedTo: { id: ME, name: 'Ravi Kumar' },
  notes: 'Ask about the quote',
  status: 'PLANNED',
  outcome: null,
  completedAt: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

describe('follow-up form values', () => {
  it('starts Planned, assigned to me, for a lead with nothing chosen', () => {
    expect(emptyFollowUpValues({ currentUserId: ME })).toMatchObject({
      party: 'lead',
      leadId: '',
      customerId: '',
      assignedToId: ME,
      status: 'PLANNED',
    });
  });

  it('prefills the party from the URL (the lead wins when both are given)', () => {
    expect(emptyFollowUpValues({ currentUserId: ME, customerId: CUSTOMER_ID })).toMatchObject({
      party: 'customer',
      customerId: CUSTOMER_ID,
    });
    expect(
      emptyFollowUpValues({ currentUserId: ME, leadId: LEAD_ID, customerId: CUSTOMER_ID }),
    ).toMatchObject({ party: 'lead', leadId: LEAD_ID, customerId: '' });
  });

  it('round-trips a saved follow-up (India time) into a body the contract accepts', () => {
    const values = toFollowUpFormValues(FOLLOW_UP);
    expect(values).toMatchObject({ dueDate: '2026-12-10', dueTime: '10:30', party: 'lead' });
    const body = toFollowUpRequest(values);
    expect(body.dueAt).toBe('2026-12-10T10:30:00+05:30');
    const parsed = followUpInputSchema.parse(body);
    expect(parsed).toMatchObject({ leadId: LEAD_ID, customerId: null, outcome: null });
  });

  it('sends only the chosen party, even when the other was picked before switching', () => {
    const values = {
      ...toFollowUpFormValues(FOLLOW_UP),
      party: 'customer' as const,
      customerId: CUSTOMER_ID,
    };
    const body = toFollowUpRequest(values);
    expect(body.leadId).toBeNull();
    expect(body.customerId).toBe(CUSTOMER_ID);
    expect(followUpInputSchema.safeParse(body).success).toBe(true);
  });

  it('"Mark done" keeps everything and sets status Done', () => {
    const body = toMarkDoneRequest(FOLLOW_UP);
    const parsed = followUpInputSchema.parse(body);
    expect(parsed).toMatchObject({
      type: 'CALL',
      leadId: LEAD_ID,
      customerId: null,
      assignedToId: ME,
      notes: 'Ask about the quote',
      status: 'DONE',
    });
    expect(Date.parse(parsed.dueAt)).toBe(Date.parse(FOLLOW_UP.dueAt));
  });
});

describe('follow-up server errors', () => {
  const error = new ApiError(400, 'validation_failed', 'Some fields are not valid.', {
    fields: [
      { path: 'dueAt', message: 'Enter the due date and time.' },
      { path: 'leadId', message: 'Choose a lead or a customer (one of them).' },
      { path: 'type', message: 'Choose a type.' },
    ],
  });

  it('puts dueAt under the date box and the party error under the combobox on screen', () => {
    expect(followUpServerErrors(error, 'lead')).toEqual({
      fields: {
        dueDate: 'Enter the due date and time.',
        leadId: 'Choose a lead or a customer (one of them).',
        type: 'Choose a type.',
      },
      form: null,
    });
    expect(followUpServerErrors(error, 'customer').fields.customerId).toBe(
      'Choose a lead or a customer (one of them).',
    );
  });

  it('sends errors that belong to no field to the Alert', () => {
    const other = new ApiError(404, 'not_found', 'This lead does not exist.');
    expect(followUpServerErrors(other, 'lead')).toEqual({
      fields: {},
      form: 'This lead does not exist.',
    });
  });
});
