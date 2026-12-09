import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/api-error';
import {
  serverFormErrors,
  toFieldName,
  UNEXPECTED_ERROR_MESSAGE,
  type ServerFormErrorOptions,
} from './server-errors';

const SIGNUP: ServerFormErrorOptions = {
  fields: ['companyName', 'name', 'email', 'mobile', 'password'],
  codeToField: { email_taken: 'email' },
};
const INVALID = 'Some fields are not valid. Check them and try again.';

function validationFailed(details: unknown) {
  return new ApiError(400, 'validation_failed', INVALID, details as Record<string, unknown>);
}

describe('toFieldName', () => {
  it.each([
    ['email', 'email'],
    ['address.city', 'address.city'],
    ['lines.0.qty', 'lines[0].qty'],
    ['lines.12', 'lines[12]'],
    ['lines.0.taxes.1.rate', 'lines[0].taxes[1].rate'],
    ['0', '0'],
  ])('maps the API path %j to the form field %j', (path, name) => {
    expect(toFieldName(path)).toBe(name);
  });
});

describe('serverFormErrors', () => {
  it('puts validation_failed messages under their fields, first message per field', () => {
    const error = validationFailed({
      fields: [
        { path: 'email', message: 'Enter a valid email address.' },
        { path: 'password', message: 'Use at least 10 characters.', code: 'too_small' },
        { path: 'email', message: 'Email is too long.' },
      ],
    });
    expect(serverFormErrors(error, SIGNUP)).toEqual({
      fields: { email: 'Enter a valid email address.', password: 'Use at least 10 characters.' },
      form: null,
    });
  });

  it('also shows the Alert when a validation path is not a form field', () => {
    const error = validationFailed({
      fields: [
        { path: 'email', message: 'Enter a valid email address.' },
        { path: 'role', message: 'Unknown role.' },
      ],
    });
    expect(serverFormErrors(error, SIGNUP)).toEqual({
      fields: { email: 'Enter a valid email address.' },
      form: INVALID,
    });
  });

  it.each([
    ['no details', undefined],
    ['malformed details', { fields: 'email' }],
    ['an empty list', { fields: [] }],
    ['only other paths', { fields: [{ path: 'user.email', message: 'x' }] }],
  ])('falls back to the Alert for validation_failed with %s', (_label, details) => {
    expect(serverFormErrors(validationFailed(details), SIGNUP)).toEqual({
      fields: {},
      form: INVALID,
    });
  });

  it('maps array rows with a field test (document lines)', () => {
    const error = validationFailed({
      fields: [
        { path: 'lines.0.qty', message: 'Enter a quantity above 0.' },
        { path: 'lines.3.itemId', message: 'Choose an item.' },
      ],
    });
    const options: ServerFormErrorOptions = {
      fields: (name) => /^lines\[\d+\]\.(qty|itemId)$/.test(name),
    };
    expect(serverFormErrors(error, options)).toEqual({
      fields: { 'lines[0].qty': 'Enter a quantity above 0.', 'lines[3].itemId': 'Choose an item.' },
      form: null,
    });
  });

  it('puts a mapped code (email_taken) under its field', () => {
    const error = new ApiError(409, 'email_taken', 'An account with this email already exists.');
    expect(serverFormErrors(error, SIGNUP)).toEqual({
      fields: { email: 'An account with this email already exists.' },
      form: null,
    });
  });

  it('shows an unmapped code in the Alert with the server message', () => {
    const error = new ApiError(409, 'email_taken', 'An account with this email already exists.');
    expect(serverFormErrors(error, { fields: ['email'] })).toEqual({
      fields: {},
      form: 'An account with this email already exists.',
    });
  });

  it.each([
    [new ApiError(401, 'invalid_credentials', 'Email or password is wrong. Try again.')],
    [new ApiError(429, 'account_locked', 'Too many failed attempts. Try again in 15 minutes.')],
    [new ApiError(403, 'account_disabled', 'This account is switched off.')],
    [new ApiError(0, 'network_error', 'You are offline. Check your internet connection.')],
    [new ApiError(500, 'internal_error', 'Something went wrong on our side.')],
  ])('shows %s in the Alert', (error) => {
    expect(serverFormErrors(error, SIGNUP)).toEqual({ fields: {}, form: error.message });
  });

  it('shows a generic message for an error that is not an ApiError', () => {
    expect(serverFormErrors(new TypeError('boom'), SIGNUP)).toEqual({
      fields: {},
      form: UNEXPECTED_ERROR_MESSAGE,
    });
  });
});
