/** The readable line of each kind of team action (pure). */
import { describe, expect, it } from 'vitest';
import { describeActivity } from './activity-summary.js';

const ASHA = { name: { to: 'Asha Patel' }, email: { to: 'asha@example.com' } };

describe('describeActivity', () => {
  it('team members and own password', () => {
    expect(describeActivity('platform.user.create', ASHA, null)).toBe(
      'Team member added: Asha Patel (asha@example.com)',
    );
    expect(describeActivity('platform.user.reset_password', ASHA, null)).toBe(
      "Team member's password reset: Asha Patel (asha@example.com)",
    );
    expect(describeActivity('platform.auth.password.changed', null, null)).toBe(
      'Changed their own password',
    );
  });

  it('announcements: the title of the row, else the title today', () => {
    const on = (action: string, changes: Record<string, unknown>, title: string | null) =>
      describeActivity(`platform.announcement.${action}`, changes, title);
    expect(on('create', { title: { to: 'Holiday' } }, 'Later title')).toBe(
      'Announcement created: Holiday',
    );
    expect(on('delete', { title: { from: 'Holiday' } }, null)).toBe(
      'Announcement deleted: Holiday',
    );
    expect(on('end', { endsAt: { from: null, to: 'x' } }, 'Holiday')).toBe(
      'Announcement ended: Holiday',
    );
    expect(on('update', { message: { from: 'a', to: 'b' } }, 'Holiday')).toBe(
      'Announcement changed: Holiday (message)',
    );
  });

  it('settings: which fields changed, never a password value', () => {
    expect(
      describeActivity('platform.billing_settings.update', { gstin: {}, address: {} }, null),
    ).toBe('Billing settings changed (GSTIN, address)');
    const email = (replaced: boolean) =>
      describeActivity(
        'platform.email_settings.update',
        { host: {}, credentialReplaced: { to: replaced } },
        null,
      );
    expect(email(true)).toBe('Email settings changed (server, password)');
    expect(email(false)).toBe('Email settings changed (server)');
  });

  it('a test email: sent or failed', () => {
    const action = 'platform.email_settings.test';
    expect(describeActivity(action, { to: { to: 'a@b.co' } }, null)).toBe(
      'Test email sent to a@b.co',
    );
    expect(
      describeActivity(action, { to: { to: 'a@b.co' }, error: { to: 'Login refused.' } }, null),
    ).toBe('Test email to a@b.co failed: Login refused.');
  });

  it('organization rows keep their own sentence; an unknown action shows its name', () => {
    expect(
      describeActivity('platform.organization.suspend', { reason: { to: 'Unpaid' } }, null),
    ).toBe('Suspended: Unpaid');
    expect(describeActivity('platform.new.thing', null, null)).toBe('platform.new.thing');
  });
});
