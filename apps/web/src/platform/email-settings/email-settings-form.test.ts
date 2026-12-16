/**
 * The email settings form helpers: values from the saved settings (password always empty), the
 * port following the security choice without overwriting a custom port, and the texts that
 * depend on the saved state.
 */
import { describe, expect, it } from 'vitest';
import type { PlatformEmailSettings } from '@erp/shared';
import {
  lastSavedText,
  passwordDescription,
  portForSecurity,
  SECURITY_OPTIONS,
  toEmailSettingsValues,
} from './email-settings-form';

const SAVED: PlatformEmailSettings = {
  configured: true,
  host: 'smtp.gmail.com',
  port: 587,
  security: 'starttls',
  username: 'noreply@erp.example.com',
  fromAddress: 'noreply@erp.example.com',
  fromName: 'Small ERP',
  passwordSet: true,
  passwordNeedsReentry: false,
  updatedAt: '2026-12-16T10:00:00.000Z',
  updatedByName: 'Mail Admin',
};

const NOT_CONFIGURED: PlatformEmailSettings = {
  ...SAVED,
  configured: false,
  host: '',
  username: '',
  fromAddress: '',
  fromName: '',
  passwordSet: false,
  updatedAt: null,
  updatedByName: null,
};

describe('toEmailSettingsValues', () => {
  it('copies the saved values as text and never holds a password', () => {
    expect(toEmailSettingsValues(SAVED)).toEqual({
      host: 'smtp.gmail.com',
      port: '587',
      security: 'starttls',
      username: 'noreply@erp.example.com',
      password: '',
      fromAddress: 'noreply@erp.example.com',
      fromName: 'Small ERP',
    });
  });
});

describe('SECURITY_OPTIONS', () => {
  it('lists the three backend modes in order', () => {
    expect(SECURITY_OPTIONS.map((option) => option.value)).toEqual(['starttls', 'ssl', 'none']);
  });
});

describe('portForSecurity', () => {
  it.each([
    ['587', 'ssl', '465'],
    ['465', 'starttls', '587'],
    ['', 'ssl', '465'],
    ['587', 'none', '25'],
  ])('a usual or empty port %j follows %s → %j', (current, security, next) => {
    expect(portForSecurity(current, security)).toBe(next);
  });

  it('keeps a custom port, an unchanged port and ignores unknown modes', () => {
    expect(portForSecurity('2525', 'ssl')).toBeNull();
    expect(portForSecurity('587', 'starttls')).toBeNull();
    expect(portForSecurity('587', 'tls')).toBeNull();
  });
});

describe('passwordDescription', () => {
  it('says the saved password is kept when left empty', () => {
    expect(passwordDescription(SAVED)).toBe('Saved ✓ — leave empty to keep');
  });

  it('asks for the password before the first save and when it cannot be read', () => {
    expect(passwordDescription(NOT_CONFIGURED)).toMatch(/App Password/);
    expect(passwordDescription({ ...SAVED, passwordNeedsReentry: true })).toMatch(/again/);
  });
});

describe('lastSavedText', () => {
  it('names who saved and when, or says nothing is set up', () => {
    expect(lastSavedText(SAVED)).toMatch(
      /^Last saved by Mail Admin on \d{2} Dec 2026, \d{2}:\d{2}\.$/,
    );
    expect(lastSavedText({ ...SAVED, updatedByName: null })).toMatch(/^Last saved on /);
    expect(lastSavedText(NOT_CONFIGURED)).toMatch(/^Not set up yet/);
  });
});
