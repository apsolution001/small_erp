/**
 * One-line summaries of the free-organization audit rows (owner 2026-12-16), create and extend, and
 * of an ended auto-renewal (owner 2026-12-29).
 * Pure (`summarize` reads only the stored `changes`).
 */
import { describe, expect, it } from 'vitest';
import { summarize } from './organization-audit.js';

describe('summarize: create and extend', () => {
  it('create: free until, users and the admin email', () => {
    expect(
      summarize('platform.organization.create', {
        companyName: { to: 'Free Co' },
        adminEmail: { to: 'asha@example.com' },
        freeUntil: { to: '2027-02-28' },
        seats: { to: 5 },
      }),
    ).toBe('Created by Cipherverse: free until 2027-02-28, 5 users, admin asha@example.com');
    expect(
      summarize('platform.organization.create', {
        adminEmail: { to: 'a@b.co' },
        freeUntil: { to: '2027-02-28' },
        seats: { to: 1 },
      }),
    ).toBe('Created by Cipherverse: free until 2027-02-28, 1 user, admin a@b.co');
  });

  it('extend: free period or trial, from / to and the reason', () => {
    expect(
      summarize('platform.organization.extend', {
        trialEndsOn: { from: '2027-01-31', to: '2027-02-28' },
        trialKind: { to: 'FREE' },
        reason: { to: 'Customer asked' },
      }),
    ).toBe('Free period extended from 2027-01-31 to 2027-02-28: Customer asked');
    expect(
      summarize('platform.organization.extend', {
        trialEndsOn: { from: '2027-01-14', to: '2027-01-21' },
        trialKind: { to: 'TRIAL' },
      }),
    ).toBe('Trial extended from 2027-01-14 to 2027-01-21');
  });

  it('a malformed row gives placeholders, never an error', () => {
    expect(summarize('platform.organization.create', null)).toBe(
      'Created by Cipherverse: free until ?, ? users, admin ?',
    );
    expect(summarize('platform.organization.extend', { trialEndsOn: 'oops' })).toBe(
      'Trial extended from ? to ?',
    );
  });
});

describe('summarize: auto-renewal', () => {
  it('says whether the team turned it off or a suspension did', () => {
    const action = 'platform.auto_renewal.cancel';
    expect(summarize(action, { reason: { to: 'turned_off' } })).toBe('Auto-renewal turned off');
    expect(summarize(action, { reason: { to: 'suspended' } })).toBe(
      'Auto-renewal turned off (organization suspended)',
    );
    expect(summarize(action, null)).toBe('Auto-renewal turned off');
  });
});
