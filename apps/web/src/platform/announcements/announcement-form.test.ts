/**
 * Announcement form values ↔ API input: local date-time ⇄ ISO instant in the browser's zone, ALL
 * sends no organizations, and on edit an untouched date is sent as the saved instant (never
 * rounded to the minute).
 */
import { describe, expect, it } from 'vitest';
import type { PlatformAnnouncement } from '@erp/shared';
import {
  announcementValues,
  emptyAnnouncementValues,
  toAnnouncementInput,
  toIsoInstant,
  toLocalInput,
} from './announcement-form';

const ORG = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';

const saved: PlatformAnnouncement = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  title: 'Release',
  message: 'New reports.',
  type: 'UPDATE',
  audience: 'SELECTED',
  organizationCount: 1,
  organizations: [{ id: ORG, name: 'Ravi Steel' }],
  startsAt: '2026-12-16T04:05:27.123Z',
  endsAt: '2026-12-20T04:05:27.123Z',
  status: 'ACTIVE',
  createdAt: '2026-12-16T04:05:27.123Z',
  updatedAt: '2026-12-16T04:05:27.123Z',
};

describe('date-time conversion', () => {
  it('round-trips a local minute through an ISO instant', () => {
    const local = '2026-12-16T09:30';
    const iso = toIsoInstant(local);
    expect(iso).toMatch(/Z$/);
    expect(toLocalInput(iso)).toBe(local);
  });

  it('keeps empty text empty and sends unreadable text as typed', () => {
    expect(toIsoInstant('')).toBe('');
    expect(toIsoInstant('   ')).toBe('');
    expect(toIsoInstant('not a date')).toBe('not a date');
    expect(toLocalInput('garbage')).toBe('');
  });
});

describe('toAnnouncementInput', () => {
  it('starts a new announcement now, for every organization, with no end', () => {
    const values = emptyAnnouncementValues(new Date(2026, 11, 16, 9, 30));
    expect(values.startsAt).toBe('2026-12-16T09:30');
    expect(values.endsAt).toBe('');
    const input = toAnnouncementInput({ ...values, title: 'T', message: 'M', type: 'INFO' });
    expect(input.organizationIds).toEqual([]);
    expect(input.endsAt).toBe('');
    expect(input.startsAt).toBe(new Date(2026, 11, 16, 9, 30).toISOString());
  });

  it('sends no organizations for ALL even when some were picked before', () => {
    const input = toAnnouncementInput({
      ...emptyAnnouncementValues(new Date()),
      audience: 'ALL',
      organizationIds: [ORG],
    });
    expect(input.organizationIds).toEqual([]);
  });

  it('sends untouched saved dates unchanged and changed ones as new instants', () => {
    const values = announcementValues(saved);
    expect(values.organizationIds).toEqual([ORG]);

    const untouched = toAnnouncementInput(values, saved);
    expect(untouched.startsAt).toBe('');
    expect(untouched.endsAt).toBe(saved.endsAt);
    expect(untouched.organizationIds).toEqual([ORG]);

    const changed = toAnnouncementInput({ ...values, endsAt: '2026-12-25T10:00' }, saved);
    expect(changed.endsAt).toBe(new Date(2026, 11, 25, 10, 0).toISOString());

    const cleared = toAnnouncementInput({ ...values, endsAt: '' }, saved);
    expect(cleared.endsAt).toBe('');
  });
});
