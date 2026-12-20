/**
 * The contact persons of an owner form (customer, supplier, lead) without a browser: the pure
 * helpers, and a real headless TanStack form holding the `contactPersons` array the editor edits
 * (TanStack Form runs without React or a DOM, as in `field-errors.test.ts`). Covers adding and
 * removing rows, the full list with ids in the request, and server errors landing on one cell.
 */
import {
  leadContactPersonsInputSchema,
  partyContactPersonsInputSchema,
  type ContactPerson,
} from '@erp/shared';
import { FieldApi, FormApi } from '@tanstack/react-form';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/core/api/api-error';
import { applyServerFieldErrors, errorMessages } from '@/core/forms/field-errors';
import { serverFormErrors } from '@/core/forms/server-errors';
import { CUSTOMER_FORM_ERRORS } from '@/modules/masters/customer/customer-form';
import { LEAD_FORM_ERRORS } from '@/modules/crm/lead/lead-form';
import {
  CONTACT_PERSONS_FIELD,
  emptyContactPerson,
  isContactPersonsErrorField,
  toContactPersonValues,
  toLeadContactPersonsRequest,
  toPartyContactPersonsRequest,
  type ContactPersonValues,
} from './contact-persons-form';

const PRIYA: ContactPerson = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  name: 'Priya Shah',
  designation: 'Purchase manager',
  mobile: '9876543210',
  email: null,
  isPrimary: true,
};
const AMIT: ContactPerson = {
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  name: 'Amit Rao',
  designation: null,
  mobile: null,
  email: 'amit@acme.in',
  isPrimary: false,
};

/** A headless form with the `contactPersons` array (mounted, as the editor's array field is). */
function peopleForm(people: readonly ContactPerson[]) {
  const form = new FormApi({
    defaultValues: { contactPersons: people.map(toContactPersonValues) },
  });
  form.mount();
  const lines = new FieldApi({ form, name: CONTACT_PERSONS_FIELD });
  lines.mount();
  const values = (): ContactPersonValues[] => form.state.values.contactPersons;
  return { form, lines, values };
}

describe('contact person values', () => {
  it('a new row is empty, has no id and is not primary', () => {
    expect(emptyContactPerson()).toEqual({
      id: null,
      name: '',
      designation: '',
      mobile: '',
      email: '',
      isPrimary: false,
    });
  });

  it('a saved person keeps its id; empty fields become empty text', () => {
    expect(toContactPersonValues(AMIT)).toEqual({
      id: AMIT.id,
      name: 'Amit Rao',
      designation: '',
      mobile: '',
      email: 'amit@acme.in',
      isPrimary: false,
    });
  });

  it('a customer / supplier body carries every line with its id and primary flag', () => {
    const lines = [toContactPersonValues(PRIYA), toContactPersonValues(AMIT), emptyContactPerson()];
    const body = toPartyContactPersonsRequest(lines);
    expect(body.map((line) => [line.id, line.isPrimary])).toEqual([
      [PRIYA.id, true],
      [AMIT.id, false],
      [null, false],
    ]);
    // The shared contract accepts the saved lines as sent (the new empty line is the server's to
    // refuse: "Enter the name.").
    const saved = partyContactPersonsInputSchema.parse(body.slice(0, 2));
    expect(saved.map((line) => line.id)).toEqual([PRIYA.id, AMIT.id]);
    expect(partyContactPersonsInputSchema.safeParse(body).success).toBe(false);
  });

  it('a lead body carries the lines with ids but never a primary flag', () => {
    const body = toLeadContactPersonsRequest([
      toContactPersonValues(PRIYA),
      { ...emptyContactPerson(), name: 'New One', isPrimary: true },
    ]);
    expect(body).toEqual([
      {
        id: PRIYA.id,
        name: 'Priya Shah',
        designation: 'Purchase manager',
        mobile: '9876543210',
        email: '',
      },
      { id: null, name: 'New One', designation: '', mobile: '', email: '' },
    ]);
    for (const line of body) expect(line).not.toHaveProperty('isPrimary');
    expect(leadContactPersonsInputSchema.parse(body)).toHaveLength(2);
  });
});

describe('the contact persons array in a form', () => {
  it('adds a row at the end ("Add contact person")', () => {
    const { lines, values } = peopleForm([PRIYA]);
    lines.pushValue(emptyContactPerson());
    expect(values()).toHaveLength(2);
    expect(values()[1]).toEqual(emptyContactPerson());
    expect(toPartyContactPersonsRequest(values()).map((line) => line.id)).toEqual([PRIYA.id, null]);
  });

  it('removes a row: the full list sent leaves that person out (the server deactivates it)', () => {
    const { lines, values } = peopleForm([PRIYA, AMIT]);
    lines.removeValue(0);
    const body = toPartyContactPersonsRequest(values());
    expect(body).toEqual([{ ...toContactPersonValues(AMIT) }]);
    lines.removeValue(0);
    expect(toPartyContactPersonsRequest(values())).toEqual([]);
  });

  it('edits typed into a row keep that row’s id, so the same person is updated', () => {
    const { form, values } = peopleForm([PRIYA, AMIT]);
    const name = new FieldApi({ form, name: 'contactPersons[1].name' });
    name.mount();
    name.handleChange('Amit R.');
    expect(toPartyContactPersonsRequest(values())[1]).toMatchObject({
      id: AMIT.id,
      name: 'Amit R.',
    });
  });
});

describe('contact person server errors', () => {
  const invalid = (fields: { path: string; message: string }[]) =>
    new ApiError(400, 'validation_failed', 'Some fields are not valid.', { fields });

  it('a cell error goes under that cell; a line id error goes to the Alert', () => {
    expect(
      serverFormErrors(
        invalid([
          { path: 'contactPersons.0.name', message: 'This person was not found. Reload the page.' },
          { path: 'contactPersons.1.isPrimary', message: 'Only one primary contact person.' },
        ]),
        CUSTOMER_FORM_ERRORS,
      ),
    ).toEqual({
      fields: {
        'contactPersons[0].name': 'This person was not found. Reload the page.',
        'contactPersons[1].isPrimary': 'Only one primary contact person.',
      },
      form: null,
    });
    expect(
      serverFormErrors(
        invalid([{ path: 'contactPersons.0.id', message: 'Invalid UUID.' }]),
        CUSTOMER_FORM_ERRORS,
      ).form,
    ).toBe('Some fields are not valid.');
  });

  it('a whole-list error (too many people) shows under the table', () => {
    expect(
      serverFormErrors(
        invalid([{ path: 'contactPersons', message: 'At most 50 contact persons.' }]),
        CUSTOMER_FORM_ERRORS,
      ).fields,
    ).toEqual({ contactPersons: 'At most 50 contact persons.' });
  });

  it('a lead has no Primary cell: its isPrimary error goes to the Alert', () => {
    expect(isContactPersonsErrorField('contactPersons[0].isPrimary', { withPrimary: false })).toBe(
      false,
    );
    expect(isContactPersonsErrorField('contactPersons[0].isPrimary', { withPrimary: true })).toBe(
      true,
    );
    expect(isContactPersonsErrorField('contactPersons[3].email', { withPrimary: false })).toBe(
      true,
    );
    expect(isContactPersonsErrorField('contactPersons[0].id', { withPrimary: true })).toBe(false);
    expect(isContactPersonsErrorField('contactPersonsX', { withPrimary: true })).toBe(false);
    expect(
      serverFormErrors(
        invalid([{ path: 'contactPersons.0.isPrimary', message: 'No primary.' }]),
        LEAD_FORM_ERRORS,
      ),
    ).toEqual({ fields: {}, form: 'Some fields are not valid.' });
  });

  it('the server message lands on the cell the editor shows (contactPersons[0].name)', () => {
    const { form } = peopleForm([PRIYA]);
    const cell = new FieldApi({ form, name: 'contactPersons[0].name' });
    cell.mount();
    const other = new FieldApi({ form, name: 'contactPersons[0].mobile' });
    other.mount();
    const { fields } = serverFormErrors(
      invalid([{ path: 'contactPersons.0.name', message: 'Enter the name.' }]),
      CUSTOMER_FORM_ERRORS,
    );
    applyServerFieldErrors(form, fields);
    expect(errorMessages(cell.state.meta.errors)).toEqual(['Enter the name.']);
    expect(errorMessages(other.state.meta.errors)).toEqual([]);
  });
});
