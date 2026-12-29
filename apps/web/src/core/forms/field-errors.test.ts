import { FieldApi, FormApi } from '@tanstack/react-form';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/api-error';
import {
  applyServerFieldErrors,
  clearServerErrors,
  clearServerFieldError,
  errorMessages,
} from './field-errors';
import { serverFormErrors } from './server-errors';
import { submitForm } from './submit-form';

/** Any form with a few text fields will do here. */
interface SampleValues {
  companyName: string;
  name: string;
  email: string;
  mobile: string;
  password: string;
}

const EMPTY: SampleValues = { companyName: '', name: '', email: '', mobile: '', password: '' };

/** A real (headless) form without client validators: TanStack Form runs without React or a DOM. */
function signupForm() {
  const submitted: SampleValues[] = [];
  const form = new FormApi({
    defaultValues: EMPTY,
    onSubmit: ({ value }) => {
      submitted.push(value);
    },
  });
  form.mount();
  const email = new FieldApi({ form, name: 'email' });
  const password = new FieldApi({ form, name: 'password' });
  email.mount();
  password.mount();
  const messages = (field: { state: { meta: { errors: unknown[] } } }) =>
    errorMessages(field.state.meta.errors);
  return { form, email, password, submitted, messages };
}

describe('positive cases', () => {
  it('reads server strings and message objects, without blanks or duplicates', () => {
    expect(
      errorMessages([
        'An account with this email already exists.',
        { message: 'Enter a valid email address.' },
        'An account with this email already exists.',
        '',
        { message: '' },
        { code: 'no_message' },
        null,
        undefined,
        42,
      ]),
    ).toEqual(['An account with this email already exists.', 'Enter a valid email address.']);
  });

  it('shows validation_failed messages under their fields', () => {
    const { form, email, password, messages } = signupForm();
    const error = new ApiError(400, 'validation_failed', 'Some fields are not valid.', {
      fields: [
        { path: 'email', message: 'Enter a valid email address.' },
        { path: 'password', message: 'Use at least 10 characters.' },
      ],
    });
    applyServerFieldErrors(form, serverFormErrors(error, { fields: ['email', 'password'] }).fields);
    expect(messages(email)).toEqual(['Enter a valid email address.']);
    expect(messages(password)).toEqual(['Use at least 10 characters.']);
  });
});

describe('negative cases', () => {
  it('never validates in the browser: values go to the server as typed', async () => {
    const { form, email, submitted, messages } = signupForm();
    email.handleChange(' Not-An-Email');
    email.handleBlur();
    await submitForm(form);
    expect(messages(email)).toEqual([]);
    expect(submitted).toEqual([{ ...EMPTY, email: ' Not-An-Email' }]);
  });

  it('needs the clear: TanStack alone refuses to submit while a server error is stored', async () => {
    const { form, submitted } = signupForm();
    applyServerFieldErrors(form, { email: 'An account with this email already exists.' });
    await form.handleSubmit();
    expect(submitted).toEqual([]);
  });
});

describe('edge cases', () => {
  it('clears a field server error when that field changes, and only that one', () => {
    const { form, email, password, messages } = signupForm();
    applyServerFieldErrors(form, { email: 'Taken.', password: 'Too short.' });
    clearServerFieldError(email);
    expect(messages(email)).toEqual([]);
    expect(messages(password)).toEqual(['Too short.']);
  });

  it('clears every server error before the next submit, so it is sent again', async () => {
    const { form, email, submitted } = signupForm();
    applyServerFieldErrors(form, { email: 'An account with this email already exists.' });
    clearServerErrors(form);
    expect(email.state.meta.errors).toEqual([]);

    applyServerFieldErrors(form, { email: 'An account with this email already exists.' });
    await submitForm(form);
    await submitForm(form);
    expect(submitted).toHaveLength(2);
  });
});
